import { sha256 } from './download.js'

const prefixes = { basic: 'bas', advanced: 'adv', expert: 'exc', master: 'mas', lunatic: 'lnt' }
const sourceKey = row => [row.date ?? row.date_added, row.lev_lnt ? 'lun' : 'std', row.title].join('/')
const arcadeKey = row => [row.releaseDate.replaceAll('-', ''), row.sheets[0].type, row.title].join('/')

function index(rows, keyOf) {
  const map = new Map()
  for (const row of rows) {
    const key = keyOf(row)
    if (!key || map.has(key)) throw Error('Missing or duplicate key ' + key)
    map.set(key, row)
  }
  return map
}

function numeric(value) {
  if (value == null || value === '') return null
  return Number.isFinite(Number(value)) ? Number(value) : null
}

function mergeNotes(local, upstream, ref, report) {
  if (local == null) return upstream
  const { tap, hold, side, shold, flick, total, bell } = local
  if (![tap, hold, side, shold, flick, total, bell].every(n => Number.isSafeInteger(n) && n >= 0) ||
      tap + hold + side + shold + flick !== total) {
    throw Error('Invalid OGKR note counts: ' + ref.key + ' ' + ref.difficulty)
  }
  report.detailedCharts++
  if (['total', 'bell'].some(k => upstream[k] != null && upstream[k] !== local[k])) {
    report.noteOverrides.push({ ...ref, upstream, total, bell })
  }
  return { total, tap, hold, side, shold, flick, bell }
}

export function merge({ sega, otoge, arcade }, ids, supplements, noteCounts) {
  const official = index(sega, sourceKey)
  const extra = index(otoge, sourceKey)
  const primary = index(arcade.songs, arcadeKey)
  const report = {
    songs: primary.size, playable: 0, removed: 0, disappeared: Object.keys(ids).filter(key => !primary.has(key)), unmatched: [], idChanges: [],
    detailedCharts: 0, noteOverrides: [], conflicts: [], missing: [], levelZero: 0, supplements: [], levelChanges: [], newIds: {}
  }
  if (official.size < 1000 || extra.size < 1000) throw Error('Incomplete online catalog')
  for (const key of official.keys()) {
    if (!primary.has(key)) report.unmatched.push(key)
  }
  const songs = []
  for (const [key, song] of primary) {
    const live = official.get(key)
    const info = extra.get(key)
    if (live && info && live.id !== info.id) {
      report.idChanges.push({ key, sega: live.id, otoge: info.id })
    }
    // Persist the mapping so editorial corrections can reuse the original identity.
    const songId = ids[key] ?? (report.newIds[key] = 'og-' + sha256(key).slice(0, 20))
    if (live && song.sheets.length !== (live.lev_lnt ? 1 : 4)) throw Error('Incomplete sheets ' + key)
    index(song.sheets, s => s.difficulty)
    const sheets = song.sheets.map(sheet => {
      const { difficulty } = sheet
      if (!Object.hasOwn(prefixes, difficulty)) throw Error('Unknown difficulty ' + difficulty)
      const field = 'lev_' + prefixes[difficulty]
      const level = live?.[field] ?? sheet.level
      if (live && !level) throw Error('Missing official level ' + key)
      const ref = { key, difficulty }
      if (live) report.playable++
      else report.removed++
      if (level !== sheet.level) report.levelChanges.push({ ...ref, level, arcade: sheet.level })
      const special = level === '0'
      const a = level === sheet.level ? numeric(sheet.internalLevel) : null
      const b = level === info?.[field] ? numeric(info[field + '_i']) : null
      let value = b ?? a
      let source = b != null ? 'otoge' : a != null ? 'arcade' : null
      if (special) {
        if (live) report.levelZero++
        value = source = null
      } else if (a != null && b != null && a !== b) {
        report.conflicts.push({ ...ref, arcade: a, otoge: b })
        value = source = null
      } else if (value == null && live) {
        const fallback = difficulty === 'master' && arcade.versions.at(-1).version === supplements.version
          ? supplements.master[key] : null
        if (fallback) {
          value = Number(fallback)
          source = 'supplement'
          report.supplements.push({ ...ref, value })
        } else report.missing.push(ref)
      }
      return {
        ...sheet, level, isSpecial: sheet.isSpecial, isLevelZero: special, regions: { jp: !!live },
        levelValue: level === sheet.level ? sheet.levelValue : numeric(level?.replace('+', '.7')),
        internalLevel: value == null ? null : value.toFixed(1),
        internalLevelValue: value, constantSource: source,
        noteDesigner: info?.[field + '_designer'] || sheet.noteDesigner,
        noteCounts: mergeNotes(noteCounts[songId]?.[difficulty], {
          total: numeric(info?.[field + '_notes']) ?? sheet.noteCounts?.total ?? null,
          bell: numeric(info?.[field + '_bells']) ?? sheet.noteCounts?.bell ?? null
        }, ref, report),
        chartLink: info?.[field + '_chart_link'] || null
      }
    })
    const row = live ?? info
    songs.push({
      ...song, songId, arcadeId: song.songId, segaId: live?.id ?? null,
      otogeId: info?.id ?? null, bpm: song.bpm ?? numeric(info?.bpm),
      chapter: row?.chapter, character: row?.character, characterId: row?.chara_id,
      enemyLevel: numeric(info?.enemy_lv), enemyType: info?.enemy_type || null,
      sheets
    })
  }
  index(songs, song => song.songId)
  const { updateTime, ...catalog } = arcade
  return { payload: { schemaVersion: 1, catalog: { ...catalog, songs }, aliases: {} }, report }
}
