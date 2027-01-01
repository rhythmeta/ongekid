"""Export only ONGEKI selectable Voice_Navi 02 and profile flavor cues from MU3."""

import soundfile
from concurrent.futures import ThreadPoolExecutor
import json, hashlib, subprocess, tempfile
import sys
import struct
from pathlib import Path


def table(b):
    """Read the CRI UTF tables referenced by the cue sheet."""
    assert b[:4] == b"@UTF"
    start, st, dt, n, cols, size, rows = struct.unpack_from(">IIIIHHI", b, 8)

    def string(i):
        return b[st + 8 + i : b.index(b"\0", st + 8 + i)].decode(errors="replace")

    p = 32
    fields = []

    def read(t, p):
        fmt = ["B", "b", "H", "h", "I", "i", "Q", "q", "f", "d", "I", "II"][t]
        a = struct.unpack_from(">" + fmt, b, p)
        v = (
            string(a[0])
            if t == 10
            else b[8 + dt + a[0] : 8 + dt + sum(a)]
            if t == 11
            else a[0]
        )
        return v, p + struct.calcsize(">" + fmt)

    for i in range(cols):
        f, k = struct.unpack_from(">BI", b, p)
        p += 5
        t = f & 15
        v = None
        if f & 32:
            v, p = read(t, p)
        fields.append((string(k), t, f, v))
    out = []
    for i in range(rows):
        p = (start & 65535) + 8 + i * size
        r = {}
        for k, t, f, v in fields:
            if f & 64:
                v, p = read(t, p)
            r[k] = v
        out.append(r)
    return out


folder = Path(sys.argv[1])
root = table((folder / "MU3.acb").read_bytes())[0]
T = {
    k: table(v)
    for k, v in root.items()
    if isinstance(v, bytes) and v.startswith(b"@UTF")
}


def tracks(index):
    for (t,) in struct.iter_unpack(">H", T["SequenceTable"][index]["TrackIndex"]):
        tr = T["TrackTable"][t]
        if tr["EventIndex"] == 65535 or tr["CommandIndex"] == 65535:
            continue
        command = T["TrackCommandTable"][tr["CommandIndex"]]["Command"]
        if command[:3] != b"\0d\4":
            continue
        a, b = struct.unpack(">HH", command[3:7])
        e = T["TrackEventTable"][tr["EventIndex"]]["Command"]
        if e[:3] != b"\x07\xd0\x04":
            continue
        yield (
            T["StringValueTable"][a]["StringValue"],
            T["StringValueTable"][b]["StringValue"],
            struct.unpack(">HH", e[3:7]),
        )


def collect():
    for x in T["CueNameTable"]:
        name = x["CueName"]
        if not name.startswith("vo_"):
            continue
        for typ, ch, (kind, index) in tracks(
            T["CueTable"][x["CueIndex"]]["ReferenceIndex"]
        ):
            if typ != "Voice_Character" or not (1000 <= int(ch) <= 1016):
                continue
            if name.startswith("vo_setting_flavor_") and int(name[-2:]) <= 10:
                yield "profileVoice", int(ch), name, kind, index
            elif kind == 3:
                for a, b, (k, i) in tracks(index):
                    if a == "Voice_Navi" and b == "02":
                        yield "navVoice", int(ch), name, k, i


awb = (folder / "MU3.awb").read_bytes()
assert awb[:4] == b"AFS2"
count, align = struct.unpack_from("<IH", awb, 8)
ids = struct.unpack_from(f"<{count}H", awb, 16)
offsets = struct.unpack_from(f"<{count + 1}I", awb, 16 + 2 * count)


def clips():
    for k, c, n, t, i in collect():
        if t == 2:
            yield k, c, n, i
        else:
            for j, (tr,) in enumerate(
                struct.iter_unpack(">H", T["SequenceTable"][i]["TrackIndex"]), 1
            ):
                cmd = T["TrackEventTable"][T["TrackTable"][tr]["EventIndex"]]["Command"]
                assert cmd.startswith(b"\x07\xd0\x04\0\2")
                yield k, c, n + "_" + str(j), int.from_bytes(cmd[5:7], "big")


def encode(row):
    k, c, n, i = row
    kind, wi = struct.unpack(">HH", T["SynthTable"][i]["ReferenceItems"])
    wave = T["WaveformTable"][wi]
    assert kind == 1 and wave["Streaming"] == 1 and wave["EncodeType"] == 2
    j = ids.index(wave["StreamAwbId"])
    audio = awb[(offsets[j] + align - 1) // align * align : offsets[j + 1]]
    assert audio.startswith(b"HCA")
    with tempfile.TemporaryDirectory() as tmp:
        raw = Path(tmp) / "clip.hca"
        wav = Path(tmp) / "clip.wav"
        raw.write_bytes(audio)
        subprocess.run(
            ["vgmstream-cli", "-i", "-o", str(wav), str(raw)],
            check=True,
            stdout=subprocess.DEVNULL,
        )
        samples, rate = soundfile.read(wav)
        out = Path(tmp) / "clip.ogg"
        soundfile.write(out, samples, rate, subtype="VORBIS")
        data = out.read_bytes()
    path = "voices/" + hashlib.sha256(data).hexdigest() + ".ogg"
    (Path(".cache") / path).write_bytes(data)
    idx = (c - 900) * 100 + int(n[-2:]) if k == "profileVoice" else c + 19001
    return (k, idx), dict(cue=n, path=path)


Path(".cache/voices").mkdir(parents=True, exist_ok=True)
file = Path("data/collectibles.json")
rows = json.loads(file.read_text())
byid = {(x["kind"], x["id"]): x for x in rows}
for x in rows:
    x.pop("voices", None)
with ThreadPoolExecutor(6) as pool:
    for key, clip in pool.map(encode, clips()):
        byid[key].setdefault("voices", []).append(clip)
for x in rows:
    if x["kind"] in ("profileVoice", "navVoice"):
        assert len(x["voices"]) == (1 if x["kind"] == "profileVoice" else 9)
print(sum(len(x.get("voices", [])) for x in rows))
file.write_text(
    "[\n"
    + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in rows)
    + "\n]\n"
)
