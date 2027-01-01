import { mkdir, readFile, writeFile, rename } from 'node:fs/promises'
import { createHash } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex')
export const coverBase = 'https://dp4p6x0xfi5o9.cloudfront.net/ongeki/img/cover/'
const urls = {
  arcade: 'https://dp4p6x0xfi5o9.cloudfront.net/ongeki/data.json',
  sega: 'https://ongeki.sega.jp/assets/json/music/music.json',
  otoge: 'https://raw.githubusercontent.com/zvuc/otoge-db/main/ongeki/data/music-ex.json'
}

async function download(url) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(45000) })
      if (!response.ok) throw Error(url + ' HTTP ' + response.status)
      return Buffer.from(await response.arrayBuffer())
    } catch (error) {
      if (attempt === 3) throw error
      await delay(1000 * 2 ** attempt)
    }
  }
}

export async function sources() {
  const data = {}, metadata = {}
  for (const [name, url] of Object.entries(urls)) {
    const bytes = await download(url)
    data[name] = JSON.parse(bytes.toString())
    metadata[name] = { url, contentSha256: sha256(bytes) }
  }
  return { data, metadata }
}

export async function jackets(songs, directory) {
  const cache = '.cache/ongekid-jackets'
  await mkdir(cache, { recursive: true })
  await mkdir(directory, { recursive: true })
  const files = [...new Set(songs.map(song => song.imageName))]
  const queue = files.values()
  let total = 0, done = 0
  for (const name of files) {
    if (!/^[a-f0-9]{64}\.png$/.test(name)) throw Error('Invalid image name ' + name)
  }
  const valid = bytes => bytes?.subarray(0, 8).toString('hex') === '89504e470d0a1a0a'
    && bytes.subarray(-8).toString('hex') === '49454e44ae426082'
    || bytes?.subarray(0, 3).toString('hex') === 'ffd8ff' && bytes.subarray(-2).toString('hex') === 'ffd9'
  async function worker() {
    for (const name of queue) {
      const path = cache + '/' + name
      let bytes = await readFile(path).catch(() => null)
      if (!valid(bytes)) {
        bytes = await download(coverBase + name)
        if (!valid(bytes)) throw Error('Invalid jacket ' + name)
        await writeFile(path + '.tmp', bytes)
        await rename(path + '.tmp', path)
      }
      await writeFile(directory + '/' + name, bytes)
      total += bytes.length
      if (++done % 200 === 0) console.log('Jackets', done, '/', files.length)
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return total
}

// Rehydrate the artwork cache in CI from the last published static assets.
// Newly extracted artwork must be deployed from the machine that imported it first.
export async function collections(items, out) {
  const queue = items.filter(item => item.image).values()
  let total = 0
  async function worker() {
    for (const { kind, id, image, imageHash } of queue) {
      if (!/^(card|ogPlate|attachment|navVoice)$/.test(kind) || !Number.isInteger(id) ||
          image !== kind + '/' + id + '.webp' || !/^[a-f0-9]{64}$/.test(imageHash)) throw Error('Invalid collectible ' + image)
      const cache = '.cache/collections/' + image
      const path = '/collections/' + kind + '/' + id + '-' + imageHash + '.webp'
      let bytes = await readFile(cache).catch(() => null)
      if (!bytes || sha256(bytes) !== imageHash) {
        bytes = await download('https://ongekid-assets.rhythmeta.org' + path)
        if (sha256(bytes) !== imageHash) throw Error('Invalid artwork ' + path)
        await mkdir('.cache/collections/' + kind, { recursive: true })
        await writeFile(cache, bytes)
      }
      await mkdir(out + '/collections/' + kind, { recursive: true })
      await writeFile(out + path, bytes)
      total += bytes.length
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return total
}

export async function voices(items, out) {
  await mkdir(out + '/voices', { recursive: true })
  await mkdir('.cache/voices', { recursive: true })
  const queue = new Set(items.flatMap(item => (item.voices ?? []).map(clip => clip.path))).values()
  let total = 0
  async function worker() {
    for (const path of queue) {
      const hash = /^voices\/([a-f0-9]{64})\.ogg$/.exec(path)?.[1]
      if (!hash) throw Error('Invalid voice path ' + path)
      const cache = '.cache/' + path
      let bytes = await readFile(cache).catch(() => null)
      if (!bytes || sha256(bytes) !== hash) {
        bytes = await download('https://ongekid-assets.rhythmeta.org/' + path)
        if (sha256(bytes) !== hash) throw Error('Invalid voice ' + path)
        await writeFile(cache, bytes)
      }
      await writeFile(out + '/' + path, bytes)
      total += bytes.length
    }
  }
  await Promise.all(Array.from({ length: 8 }, worker))
  return total
}
