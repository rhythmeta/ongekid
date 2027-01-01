"""Run from ongekid with GameData/A000 roots then option directories in update order."""

import hashlib
import json
import sys
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import xml.etree.ElementTree as ET
import UnityPy
from PIL import Image
from UnityPy.enums import TextureFormat

kinds = {
    "Card": "card",
    "Trophy": "title",
    "NamePlate": "ogPlate",
    "Attachment": "attachment",
    "Costume": "costume",
    "SystemVoice": "navVoice",
    "ProfileVoice": "profileVoice",
    "Skill": None,
}
prefixes = {
    "card": "card",
    "ogPlate": "userplate",
    "attachment": "attachment",
    "navVoice": "navivoice",
}
data = {key: {} for key in kinds}
art = {}
for root in map(Path, sys.argv[1:]):
    assert root.is_dir(), root
    assets = root.parent.parent / "assets" if root.name == "A000" else root / "assets"
    art.update((p.name, p) for p in assets.glob("ui_*"))
    for key in kinds:
        for path in (root / key.lower()).glob("*/" + key + ".xml"):
            x = ET.parse(path).getroot()
            data[key][int(x.findtext("Name/id"))] = x


def skill(key):
    x = data["Skill"][int(key)]
    return dict(
        name=x.findtext("Name/str"),
        category=x.findtext("CategoryIcon"),
        info=x.findtext("Info/str"),
    )


def decode_artwork(texture, kind):
    image = texture.image
    if kind != "ogPlate" or texture.m_TextureFormat != TextureFormat.RGB565:
        return image

    # MU3 UserPlate packs A and Y at full resolution. The blue plane stores
    # horizontally subsampled Cb on the left and Cr on the right (4:2:2).
    alpha, y, chroma = image.split()
    width, height = image.size
    if width % 2:
        raise ValueError(f"Invalid UserPlate width: {width}")
    cb, cr = (
        chroma.crop((x, 0, x + width // 2, height)).resize(
            image.size, Image.Resampling.BILINEAR
        )
        for x in (0, width // 2)
    )
    result = Image.merge("YCbCr", (y, cb, cr)).convert("RGB")
    result.putalpha(alpha)
    return result


def item(pair):
    key, i = pair
    x = data[key][i]
    kind = kinds[key]
    row = dict(kind=kind, id=i, name=x.findtext("Name/str") or "")
    if key == "Card":
        row["rare"] = x.findtext("Rarity").replace("SRPlus", "SR+")
        # LevelParam: trial, stars 1–5, N-only stars 7/9/11, then 超解花.
        levels = [int(p.text) for p in x.findall("LevelParam/int")]
        power = levels[1:6]
        if row["rare"] == "N":
            for upper in levels[6:9]:
                power.extend([(power[-1] + upper) // 2, upper])
        row["card"] = dict(
            number=x.findtext("CardNumberString") or "",
            attribute=x.findtext("Attribute"),
            power=power,
            enhancedPower=levels[9],
            skill=skill(x.findtext("SkillID/id")),
            enhanced=skill(x.findtext("ChoKaikaSkillID/id")),
        )
    if key == "Trophy":
        row.update(
            rare=x.findtext("TrophyRarityType"),
            condition=x.findtext("Description") or "",
        )
    if kind in prefixes:
        path = art.get(f"ui_{prefixes[kind]}_{i:06d}")
        if path:
            row["image"] = f"{kind}/{i}.webp"
            dest = Path(".cache/collections") / row["image"]
            # Older plate caches contain the packed channels rendered as RGB.
            if (
                kind == "ogPlate"
                or not dest.exists()
                or dest.stat().st_mtime < path.stat().st_mtime
            ):
                dest.parent.mkdir(exist_ok=True, parents=True)
                obj = next(
                    o
                    for o in UnityPy.load(str(path)).objects
                    if o.type.name == "Texture2D"
                )
                decode_artwork(obj.read(), kind).save(
                    dest.with_suffix(".tmp"), format="WEBP", quality=87, method=2
                )
                dest.with_suffix(".tmp").replace(dest)
            row["imageHash"] = hashlib.sha256(dest.read_bytes()).hexdigest()
    return row


pairs = [
    (key, i)
    for key in kinds
    if kinds[key]
    for i, x in sorted(data[key].items())
    if x.findtext("Disabled") != "true"
]
if not all(data.values()):
    raise ValueError("Missing game data")
with ThreadPoolExecutor(5) as pool:
    rows = list(pool.map(item, pairs))
print(Counter((x["kind"], bool(x.get("image"))) for x in rows))
Path("data/collectibles.json").write_text(
    "[\n"
    + ",\n".join(json.dumps(x, ensure_ascii=False, separators=(",", ":")) for x in rows)
    + "\n]\n"
)
