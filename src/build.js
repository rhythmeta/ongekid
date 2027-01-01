import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { sources, jackets, collections, voices, sha256, coverBase } from './download.js'
import { merge } from './catalog.js'

const json = async path => JSON.parse(await readFile(path, 'utf8'))
const save = async (path, value) => {
  await writeFile(path + '.tmp', JSON.stringify(value, null, 2) + '\n')
  await rename(path + '.tmp', path)
}

const idsPath = 'data/song-id-map.json'
const ids = await json(idsPath)
const supplements = await json('data/supplements.json')
const noteCounts = await json('data/note-counts.json')
const { data, metadata } = await sources()
const { payload, report } = merge(data, ids, supplements, noteCounts)
payload.catalog.collectibles = await json('data/collectibles.json')
// Translation files are independent of the game-data extraction. Missing keys fall back to Japanese.
const translations = {}
for (const language of ['zh-Hans', 'zh-Hant', 'en']) {
  const entries = await json('data/translations/' + language + '.json')
  let localized = 0
  for (const item of payload.catalog.collectibles) {
    const key = item.kind + '/' + item.id
    const value = entries[key]
    if (!value) continue
    if (typeof value !== 'object' || Array.isArray(value)) throw Error('Invalid ' + language + ' translation for ' + key)
    item.translations ??= {}
    item.translations[language] = value
    localized++
  }
  translations[language] = localized
}
report.translations = translations
report.collectibles = payload.catalog.collectibles.length
await mkdir('artifacts', { recursive: true })
await save('artifacts/report.json', report)
console.log(Object.fromEntries(Object.entries(report).map(([k, v]) =>
  [k, typeof v === 'object' ? Object.keys(v).length : v])))
if (report.unmatched.length) throw Error('Official entries missing in arcade-songs. See artifacts/report.json')
if (report.disappeared.length) throw Error('Registered songs disappeared. Reconcile data/song-id-map.json with artifacts/report.json')
if (Object.keys(report.newIds).length) {
  const updated = { ...ids, ...report.newIds }
  await save('artifacts/song-id-map.json', updated)
  if (process.argv.includes('--update-ids')) await save(idsPath, updated)
}

const bytes = Buffer.from(JSON.stringify(payload))
const digest = sha256(bytes)
const bundle = '/bundles/' + digest + '.json'
const catalogOnly = process.argv.includes('--catalog-only')
const out = catalogOnly ? 'catalog-only' : 'dist'
const sizes = { bundleBytes: bytes.length }
await mkdir(out + '/bundles', { recursive: true })
if (!catalogOnly) sizes.jacketBytes = await jackets(payload.catalog.songs, out + '/jackets')
if (!catalogOnly) sizes.collectibleBytes = await collections(payload.catalog.collectibles, out)
if (!catalogOnly) sizes.voiceBytes = await voices(payload.catalog.collectibles, out)
await writeFile(out + bundle, bytes)
const base = (process.env.STATIC_BASE_URL || 'https://ongekid-assets.rhythmeta.org').replace(/\/+$/, '')
const jacketBaseUrl = catalogOnly ? coverBase : base + '/jackets/'
await save(out + '/community-index.json', {
  schemaVersion: 1, game: 'ongekid',
  songs: Object.fromEntries(payload.catalog.songs.map(({ songId }) => [songId, payload.aliases[songId] ?? []])),
  catalog: payload.catalog.songs.map(({ songId, title, artist, imageName }) => ({
    songIdentifier: songId, title, artist, coverUrl: jacketBaseUrl + encodeURIComponent(imageName)
  }))
})
await save(out + '/manifest.json', {
  schemaVersion: 1, product: 'ongekid', version: 'bundle-' + digest.slice(0, 16),
  bundle, sha256: digest, sizes, createdAt: new Date().toISOString(),
  sources: {
    ...metadata,
    supplement: { url: supplements.source, contentSha256: sha256(JSON.stringify(supplements)) },
    noteCounts: { contentSha256: sha256(JSON.stringify(noteCounts)) }
  },
  assets: { jacketBaseUrl }
})
console.log(out + '/manifest.json', sizes)
if (!catalogOnly) {
  await writeFile(out + '/_headers', `/*
  Access-Control-Allow-Origin: *
/community-index.json
  Cache-Control: public, max-age=300
/manifest.json
  Cache-Control: public, max-age=60, must-revalidate
/bundles/*
  Cache-Control: public, max-age=31536000, immutable
/voices/*
  Cache-Control: public, max-age=31536000, immutable
/collections/*
  Cache-Control: public, max-age=31536000, immutable
/jackets/*
  Cache-Control: public, max-age=31536000, immutable
`)
}
