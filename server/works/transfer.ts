import { randomBytes, randomUUID } from 'node:crypto'
import { createReadStream, existsSync } from 'node:fs'
import { type FileHandle, lstat, open, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { buffer } from 'node:stream/consumers'
import { crc32 } from 'node:zlib'
import express, { type Express, type Response } from 'express'
import sharp from 'sharp'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { z } from 'zod'
import type { Bot } from '../../shared/types.ts'
import { scopedWorkAssets } from '../../shared/works/workAssets.ts'
import { botSchema } from '../storage/schema.ts'
import type { Store } from '../storage/store.ts'
import { exportManuscript, importManuscript } from './atelier.ts'
import { BOX_OVERHEAD, openBox, seal } from '../security/cryptoBox.ts'
import { readMedia, saveUpload } from '../media/media.ts'
import { checkStillAvif, decodePixels } from '../media/avif.ts'
import {
  digest,
  exportPack,
  installPack,
  maxPackEntries,
  packImageMime,
  packManifest,
  packPath,
  packSchema,
  registerImagePacks,
  type ImagePack,
} from './imagePack.ts'

const MiB = 1024 * 1024
const maxZip = 2048 * MiB
const maxText = 32 * MiB
const maxFiles = 20000
const format = z.enum(['echo', 'atelier'])
const manifest = z.object({ format: z.literal('echo.ai/work'), version: z.literal(1), bot: botSchema })
const manuscript = z.object({
  title: z.string(),
  files: z.array(z.object({ path: z.string(), text: z.string() })).max(maxFiles),
})
const utf8 = new TextDecoder('utf-8', { fatal: true })

function linkedAssets(bot: Bot) {
  return [...(bot.assets ?? []), ...bot.characters.flatMap((c) => c.assets ?? [])]
}

function imageRefs(bot: Bot) {
  return new Set(
    [
      bot.cover,
      ...bot.characters.map((c) => c.avatar),
      ...bot.images.map((i) => i.url),
      ...linkedAssets(bot).map((i) => i.url),
    ].filter(Boolean),
  )
}

function checkedPath(name: string) {
  if (
    name.length > 1024 ||
    /[\\:\0-\x1f]/.test(name) ||
    name.split('/').some((part) => !part || part === '.' || part === '..')
  )
    throw Error('유효하지 않은 작품 파일 경로입니다.')
  return name
}

// Folder uploads and zipped folders may have a wrapper directory. Never resolve
// a client-provided path against the local filesystem.
function stripRoot<T>(files: Map<string, T>) {
  if (files.has('work.json') || files.has('_keywords.md')) return files
  const roots = [...files.keys()].filter(
    (name) => name.endsWith('/_keywords.md') || name.endsWith('/work.json'),
  )
  if (roots.length !== 1)
    throw Error('작품 하나만 선택하세요. Echo 작품 ZIP 또는 _keywords.md가 있는 원고가 필요합니다.')
  const prefix = roots[0].slice(0, roots[0].lastIndexOf('/') + 1)
  const result = new Map<string, T>()
  for (const [name, value] of files) {
    if (!name.startsWith(prefix)) throw Error('한 작품 폴더에 포함된 파일만 가져올 수 있습니다.')
    result.set(name.slice(prefix.length), value)
  }
  return result
}

// Match the schema's UTF-16 length limit without splitting a surrogate pair.
function titlePrefix(value: string, limit: number) {
  return value.slice(0, limit).replace(/[\uD800-\uDFFF]/gu, '')
}

function readManuscript(files: Map<string, string>, title: string) {
  if (!files.has('_keywords.md') || [...files.keys()].some((name) => !/\.(md|jsx)$/i.test(name)))
    throw Error('AtelierX에서 내보낸 원고와 _keywords.md를 함께 선택하세요.')
  return importManuscript(files, titlePrefix(title.trim(), 100) || '가져온 작품')
}

async function indexArchive(zip: yauzl.ZipFile, signal: AbortSignal) {
  if (zip.entryCount > maxFiles + maxPackEntries + 1) throw Error('작품 ZIP의 파일 수가 너무 많습니다.')
  let bytes = 0
  const files = new Map<string, yauzl.Entry>()
  for await (const entry of zip.eachEntry()) {
    signal.throwIfAborted()
    const name = entry.fileName
    const kind = (entry.externalFileAttributes >>> 16) & 0xf000
    const directory = name.endsWith('/')
    checkedPath(directory ? name.slice(0, -1) : name)
    if ((kind && kind !== (directory ? 0x4000 : 0x8000)) || entry.isEncrypted() || !entry.canDecodeFileData())
      throw Error('일반 파일로만 구성된 암호 없는 ZIP을 선택하세요.')
    if (directory) continue
    if (files.has(name)) throw Error('ZIP 안에 경로가 중복된 파일이 있습니다.')
    bytes += entry.uncompressedSize
    if (entry.uncompressedSize > maxText || bytes > maxZip)
      throw Error('압축 해제 용량을 초과했습니다. 파일당 32 MiB, 전체 2 GiB까지 가능합니다.')
    files.set(name, entry)
  }
  const rooted = stripRoot(files)
  // An additional allowance applies only to an Echo pack, never to ordinary
  // uploads, manuscripts, folders or unrelated paths in the same archive.
  let ordinary = zip.entryCount
  if (rooted.has('work.json') && rooted.has(packManifest)) {
    ordinary--
    for (const name of rooted.keys()) if (packPath.test(name)) ordinary--
  }
  if (ordinary > maxFiles) throw Error('작품 ZIP에는 일반 파일을 20,000개까지 넣을 수 있습니다.')
  return rooted
}

async function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry) {
  // yauzl validates the decompressed length. Verify the contents before saving them.
  const data = await buffer(await zip.openReadStreamPromise(entry))
  if (data.length !== entry.uncompressedSize || crc32(data) !== entry.crc32)
    throw Error('손상된 작품 파일입니다. 다시 내보내세요.')
  return data
}

// ZIP needs random access to the central directory and every asset. Stage the
// upload in authenticated blocks with a disposable key, even in session mode.
// A crash can leave only ciphertext, and a 2 GiB archive never has to fit in RAM.
const blockSize = 256 * 1024
class StagedArchive extends yauzl.RandomAccessReader {
  file: FileHandle
  key = randomBytes(32)
  size = 0
  cached?: { index: number; bytes: Buffer }

  constructor(file: FileHandle) {
    super()
    this.file = file
  }

  async receive(input: Readable, signal: AbortSignal) {
    const block = Buffer.allocUnsafe(blockSize)
    let index = 0
    let used = 0
    await pipeline(
      input,
      async (chunks) => {
        for await (const chunk of chunks) {
          this.size += chunk.length
          if (this.size > maxZip) throw Error('ZIP 파일은 2 GiB까지 가능합니다.')
          let offset = 0
          while (offset < chunk.length) {
            const count = chunk.copy(block, used, offset)
            used += count
            offset += count
            if (used === blockSize) {
              await this.file.writeFile(seal(this.key, block, 'zip/' + index++))
              used = 0
            }
          }
        }
      },
      { signal },
    )
    if (used) await this.file.writeFile(seal(this.key, block.subarray(0, used), 'zip/' + index))
    return yauzl.fromRandomAccessReaderPromise(this, this.size, {
      autoClose: false,
      strictFileNames: true,
      validateEntrySizes: true,
    })
  }

  async *range(start: number, end: number) {
    if (start < 0 || start > end || end > this.size) throw Error('손상된 작품 파일입니다.')
    while (start < end) {
      const index = Math.floor(start / blockSize)
      const base = index * blockSize
      if (this.cached?.index !== index) {
        const encrypted = Buffer.allocUnsafe(Math.min(this.size - base, blockSize) + BOX_OVERHEAD)
        let offset = 0
        while (offset < encrypted.length) {
          const position = index * (blockSize + BOX_OVERHEAD) + offset
          const { bytesRead } = await this.file.read(encrypted, offset, encrypted.length - offset, position)
          if (!bytesRead) throw Error('손상된 작품 파일입니다.')
          offset += bytesRead
        }
        this.cached = { index, bytes: openBox(this.key, encrypted, 'zip/' + index) }
      }
      yield this.cached.bytes.subarray(start - base, end - base)
      start = base + blockSize
    }
  }

  _readStreamForRange(start: number, end: number) {
    return Readable.from(this.range(start, end), { objectMode: false })
  }
}

async function importPack(
  zip: yauzl.ZipFile,
  files: Map<string, yauzl.Entry>,
  expectedOrdinary: number,
  dataDir: string,
  created: string[],
  signal: AbortSignal,
  key?: Buffer,
): Promise<ImagePack> {
  const meta = files.get(packManifest)
  if (!meta) throw Error('이미지 묶음의 목록이 없습니다.')
  const manifest = JSON.parse(utf8.decode(await readEntry(zip, meta)))
  if (Array.isArray(manifest?.entries) && manifest.entries.length > maxPackEntries)
    throw Error('이미지 묶음 목록은 50,000개까지 가능합니다.')
  const { entries } = packSchema.parse(manifest)
  const hashes = [...new Set(entries.map((item) => item.hash))]
  if (files.size !== expectedOrdinary + hashes.length + 1)
    throw Error('이미지 묶음의 목록과 파일 수가 일치하지 않습니다.')
  const ordered = hashes
    .map((hash) => {
      const entry = files.get('image-pack/' + hash)
      if (!entry) throw Error('이미지 묶음의 파일이 누락되었습니다.')
      return { hash, entry }
    })
    .sort((a, b) => a.entry.relativeOffsetOfLocalHeader - b.entry.relativeOffsetOfLocalHeader)
  const saved: ImagePack['files'] = []
  // Bound decoding and file writes. Wait for siblings even on failure so that
  // rollback also covers files finished after the first error or disconnect.
  for (let i = 0; i < ordered.length; i += 4) {
    signal.throwIfAborted()
    const batch = await Promise.allSettled(
      ordered.slice(i, i + 4).map(async ({ hash, entry }) => {
        const data = await readEntry(zip, entry)
        const mime = await packImageMime(data, hash)
        signal.throwIfAborted()
        const storage = await saveUpload(dataDir, data, key, 'pack')
        created.push(join(dataDir, storage))
        return { hash, mime, storage, bytes: data.length }
      }),
    )
    for (const result of batch) {
      if (result.status === 'rejected') throw result.reason
      saved.push(result.value)
    }
  }
  return { entries, files: saved }
}

async function importZip(
  zip: yauzl.ZipFile,
  title: string,
  dataDir: string,
  created: string[],
  signal: AbortSignal,
  key?: Buffer,
): Promise<{ bot: Bot; pack?: ImagePack }> {
  try {
    const files = await indexArchive(zip, signal)
    const meta = files.get('work.json')
    if (!meta) {
      const texts = new Map<string, string>()
      let size = 0
      for (const [name, entry] of files) {
        signal.throwIfAborted()
        size += entry.uncompressedSize
        if (size > maxText) throw Error('원고 용량은 32 MiB까지 가능합니다.')
        texts.set(name, utf8.decode(await readEntry(zip, entry)))
      }
      return { bot: readManuscript(texts, title) }
    }
    const bot = scopedWorkAssets(manifest.parse(JSON.parse(utf8.decode(await readEntry(zip, meta)))).bot)
    for (const person of bot.characters) delete person.actorSource
    const refs = imageRefs(bot)
    if ((!bot.imagePack && files.size !== refs.size + 1) || [...refs].some((url) => !files.has(url.slice(1))))
      throw Error('작품의 이미지 목록과 ZIP 안의 파일이 일치하지 않습니다.')
    const remap = new Map([['', '']])
    for (const url of refs) {
      signal.throwIfAborted()
      const data = await readEntry(zip, files.get(url.slice(1))!)
      const image = sharp(data, { limitInputPixels: 36000000 })
      const info = await image.metadata()
      const extension = url.endsWith('.avif') ? 'avif' : 'webp'
      if (extension === 'avif') {
        checkStillAvif(data, info)
        await decodePixels(image)
      } else if (info.format !== 'webp' || data.readUInt32LE(4) + 8 !== data.length)
        throw Error('유효한 WebP 이미지가 필요합니다.')
      const name = await saveUpload(dataDir, data, key, extension)
      created.push(join(dataDir, name))
      remap.set(url, '/' + name)
    }
    bot.cover = remap.get(bot.cover)!
    for (const c of bot.characters) c.avatar = remap.get(c.avatar)!
    for (const image of bot.images) image.url = remap.get(image.url)!
    // Preserve the author's Markdown paths without looking them up in the recipient's gallery.
    for (const image of linkedAssets(bot)) image.url = remap.get(image.url)!
    if (!bot.imagePack) return { bot }
    const pack = await importPack(zip, files, refs.size + 1, dataDir, created, signal, key)
    bot.imagePack = randomUUID()
    return { bot, pack }
  } finally {
    zip.close()
  }
}

function saveCopy(db: Store, bot: Bot, pack?: ImagePack) {
  const id = randomUUID()
  // A new work never inherits an existing room, revision or widget approval.
  db.transaction(() => {
    const titles = new Set(
      db.db
        .prepare("SELECT json_extract(body,'$.title') AS title FROM bots")
        .all()
        .map((r) => r.title),
    )
    let title = bot.title
    for (let i = 1; titles.has(title); i++) {
      const suffix = i === 1 ? ' (사본)' : ' (사본 ' + i + ')'
      title = titlePrefix(bot.title, 100 - suffix.length) + suffix
    }
    const copy = botSchema.parse({ ...bot, id, title })
    if (Buffer.byteLength(JSON.stringify(copy)) > maxText)
      throw Error('작품 설정은 32 MiB까지 저장할 수 있습니다.')
    if (pack) installPack(db.db, id, copy.imagePack!, pack)
    db.saveBot(copy)
  })
  return { id }
}

async function receiveArchive(
  input: Readable,
  title: string,
  dataDir: string,
  db: Store,
  signal: AbortSignal,
  key?: Buffer,
) {
  const path = join(dataDir, '.work-' + randomUUID() + '.part')
  const archive = new StagedArchive(await open(path, 'wx+', 0o600))
  const created: string[] = []
  try {
    const zip = await archive.receive(input, signal)
    const { bot, pack } = await importZip(zip, title, dataDir, created, signal, key)
    signal.throwIfAborted()
    return saveCopy(db, bot, pack)
  } catch (error) {
    for (let i = 0; i < created.length; i += 16)
      await Promise.allSettled(created.slice(i, i + 16).map((file) => unlink(file)))
    if (error instanceof z.ZodError || (error instanceof Error && /[가-힣]/.test(error.message))) throw error
    throw Error('작품을 가져오지 못했습니다. ZIP 형식과 파일 손상 여부, 저장 공간을 확인하세요.')
  } finally {
    archive.key.fill(0)
    await archive.file.close().catch(() => {})
    await unlink(path).catch(() => {})
  }
}

type Asset = { name: string; path: string; bytes: number; storage?: string; hash?: string }
async function plan(db: Store, bot: Bot, kind: z.infer<typeof format>, dataDir: string, key?: Buffer) {
  // A shared copy has its own identity and no link back to the author's library.
  bot = scopedWorkAssets({
    ...bot,
    characters: bot.characters.map(({ actorSource, ...character }) => character),
    images: bot.images
      .filter((image) => !image.retired)
      .map((image) => (image.expressionId ? { ...image, expressionId: randomUUID() } : image)),
  })
  const texts =
    kind === 'atelier'
      ? exportManuscript(bot)
      : new Map([['work.json', JSON.stringify({ format: 'echo.ai/work', version: 1, bot })]])
  let total = 0
  for (const [path, body] of texts) {
    checkedPath(path)
    total += Buffer.byteLength(body)
  }
  if (total > maxText) throw Error('작품 원고가 32 MiB를 초과했습니다.')
  const assets: Asset[] = []
  const artRoot = existsSync('public/art') ? 'public' : 'dist'
  const urls = kind === 'echo' ? [...imageRefs(bot)] : []
  if (urls.length + texts.size > maxFiles) throw Error('내보낼 파일은 20,000개까지 가능합니다.')
  // Limit concurrent filesystem requests when a work contains thousands of images.
  for (let i = 0; i < urls.length; i += 32) {
    const batch = await Promise.all(
      urls.slice(i, i + 32).map(async (url) => {
        const name = checkedPath(url.slice(1))
        const path = url.startsWith('/art/') ? resolve(artRoot, name) : join(dataDir, name)
        const file = await lstat(path).catch(() => null)
        if (!file?.isFile())
          throw Error(
            '작품에 연결된 이미지 파일이 없습니다. 커버, 인물, 내부 이미지와 마크다운 경로를 확인하세요.',
          )
        const bytes = file.size - (key && name.startsWith('uploads/') ? BOX_OVERHEAD : 0)
        if (bytes <= 0 || bytes > maxText)
          throw Error('이미지 파일의 용량을 확인하세요. 한 장에 32 MiB까지 가능합니다.')
        return { name, path, bytes }
      }),
    )
    for (const asset of batch) {
      total += asset.bytes
      assets.push(asset)
    }
  }
  if (kind === 'echo' && bot.imagePack) {
    const { entries, files } = exportPack(db.db, bot.id, bot.imagePack)
    const manifest = JSON.stringify({ version: 1, entries })
    const size = Buffer.byteLength(manifest)
    if (size > maxText) throw Error('이미지 묶음 목록이 32 MiB를 초과했습니다.')
    texts.set(packManifest, manifest)
    total += size
    for (const { hash, storage, bytes } of files) {
      assets.push({ name: 'image-pack/' + hash, path: join(dataDir, storage), storage, bytes, hash })
      total += bytes
    }
  }
  const overhead = [...texts.keys(), ...assets.map((a) => a.name)].reduce(
    (n, name) => n + 256 + 2 * Buffer.byteLength(name),
    1024,
  )
  if (total + overhead > maxZip) throw Error('내보낼 작품이 2 GiB를 초과했습니다.')
  return { texts, assets }
}

async function readAsset(asset: Asset, dataDir: string, key?: Buffer) {
  const data = await readMedia(dataDir, asset.storage ?? asset.name, key)
  if (asset.hash && (data.length !== asset.bytes || digest(data) !== asset.hash))
    throw Error('저장된 이미지 묶음이 손상되었습니다.')
  return data
}

async function download(
  res: Response,
  db: Store,
  bot: Bot,
  kind: z.infer<typeof format>,
  dataDir: string,
  key?: Buffer,
) {
  const { texts, assets } = await plan(db, bot, kind, dataDir, key)
  if (res.destroyed) return
  const zip = new yazl.ZipFile()
  const output = zip.outputStream as Readable
  zip.on('error', (error) => output.destroy(error))
  const name = titlePrefix(bot.title, 70).replace(/[\\/:*?"<>|\x00-\x1f]/g, '_')
  res.attachment(name + '.' + kind + '.zip')
  const finished = pipeline(output, res)
  let active: Readable | undefined
  res.on('close', () => active?.destroy())
  for (const [path, text] of texts) zip.addBuffer(Buffer.from(text), checkedPath(path), { compress: false })
  for (const asset of assets) {
    zip.addReadStreamLazy(asset.name, { compress: false, size: asset.bytes }, (done) => {
      if (res.destroyed) return
      active =
        asset.storage || (key && asset.name.startsWith('uploads/'))
          ? Readable.from([readAsset(asset, dataDir, key)], { objectMode: false })
          : createReadStream(asset.path)
      active.on('error', (error) => output.destroy(error))
      done(null, active)
    })
  }
  zip.end()
  await finished
}

export function registerTransfers(app: Express, db: Store, dataDir: string, key?: Buffer) {
  registerImagePacks(app, db, dataDir, key)
  let importing = 0
  app.post('/api/works/import', async (req, res) => {
    if (!req.is('application/zip')) return res.status(415).json({ error: '작품 ZIP 파일을 선택하세요.' })
    if (Number(req.headers['content-length']) > maxZip) throw Error('ZIP 파일은 2 GiB까지 가능합니다.')
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    importing++
    try {
      const imported = await receiveArchive(
        req,
        typeof req.query.title === 'string' ? req.query.title : '',
        dataDir,
        db,
        abort.signal,
        key,
      )
      res.json(imported)
    } catch (error) {
      if (!abort.signal.aborted) throw error
    } finally {
      importing--
    }
  })
  app.post('/api/works/manuscript', express.json({ limit: '64mb' }), (req, res) => {
    const { files, title } = manuscript.parse(req.body)
    const texts = new Map<string, string>()
    let size = 0
    for (const { path, text } of files) {
      if (texts.has(checkedPath(path))) throw Error('같은 파일 경로가 두 번 포함됐습니다.')
      size += Buffer.byteLength(text)
      if (size > maxText) throw Error('원고 용량은 32 MiB까지 가능합니다.')
      texts.set(path, text.replace(/^\uFEFF/, ''))
    }
    res.json(saveCopy(db, readManuscript(stripRoot(texts), title)))
  })
  app.post('/api/bots/:id/export-check', express.json({ limit: '4kb' }), async (req, res) => {
    const { assets } = await plan(
      db,
      botSchema.parse(db.bot(req.params.id)),
      format.parse(req.body?.format),
      dataDir,
      key,
    )
    // Surface authentication failures before the browser starts downloading a ZIP.
    for (const asset of assets) {
      if (res.destroyed) return
      if (asset.storage || (key && asset.name.startsWith('uploads/')))
        (await readAsset(asset, dataDir, key)).fill(0)
    }
    res.json({ ok: true })
  })
  app.get('/api/bots/:id/export', async (req, res) => {
    await download(
      res,
      db,
      botSchema.parse(db.bot(req.params.id)),
      format.parse(req.query.format ?? 'echo'),
      dataDir,
      key,
    )
  })
  // A closed HTTP connection can still have pending writes and rollback work.
  return () => importing > 0
}
