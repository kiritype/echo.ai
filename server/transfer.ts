import { randomUUID } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { lstat, mkdtemp, open, rm, unlink } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { Transform, type Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { buffer } from 'node:stream/consumers'
import { crc32 } from 'node:zlib'
import express, { type Express, type Response } from 'express'
import sharp from 'sharp'
import yauzl from 'yauzl'
import yazl from 'yazl'
import { z } from 'zod'
import type { Bot } from '../shared.ts'
import { botSchema } from './schema.ts'
import type { Store } from './store.ts'
import { exportManuscript, importManuscript } from './atelier.ts'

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

function imageRefs(bot: Bot) {
  return new Set(
    [bot.cover, ...bot.characters.map((c) => c.avatar), ...bot.images.map((i) => i.url)].filter(Boolean),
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

async function indexArchive(zip: yauzl.ZipFile) {
  if (zip.entryCount > maxFiles) throw Error('작품 ZIP에는 파일을 20,000개까지 넣을 수 있습니다.')
  let bytes = 0
  const files = new Map<string, yauzl.Entry>()
  for await (const entry of zip.eachEntry()) {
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
  return stripRoot(files)
}

async function readEntry(zip: yauzl.ZipFile, entry: yauzl.Entry) {
  // yauzl validates the decompressed length. Verify the contents before saving them.
  const data = await buffer(await zip.openReadStreamPromise(entry))
  if (data.length !== entry.uncompressedSize || crc32(data) !== entry.crc32)
    throw Error('손상된 작품 파일입니다. 다시 내보내세요.')
  return data
}

async function importZip(
  path: string,
  title: string,
  uploads: string,
  created: string[],
  signal: AbortSignal,
) {
  const zip = await yauzl.openPromise(path, {
    autoClose: false,
    strictFileNames: true,
    validateEntrySizes: true,
  })
  try {
    const files = await indexArchive(zip)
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
      return readManuscript(texts, title)
    }
    const { bot } = manifest.parse(JSON.parse(utf8.decode(await readEntry(zip, meta))))
    const refs = imageRefs(bot)
    if (files.size !== refs.size + 1 || [...refs].some((url) => !files.has(url.slice(1))))
      throw Error('작품의 이미지 목록과 ZIP 안의 파일이 일치하지 않습니다.')
    const remap = new Map([['', '']])
    for (const url of refs) {
      signal.throwIfAborted()
      const data = await readEntry(zip, files.get(url.slice(1))!)
      const info = await sharp(data, { limitInputPixels: 36000000 }).metadata()
      if (info.format !== 'webp' || data.readUInt32LE(4) + 8 !== data.length)
        throw Error('유효한 WebP 이미지가 필요합니다.')
      const name = randomUUID() + '.webp'
      const target = join(uploads, name)
      const output = await open(target, 'wx')
      created.push(target)
      try {
        await output.writeFile(data)
      } finally {
        await output.close()
      }
      remap.set(url, '/uploads/' + name)
    }
    bot.cover = remap.get(bot.cover)!
    for (const c of bot.characters) c.avatar = remap.get(c.avatar)!
    for (const image of bot.images) image.url = remap.get(image.url)!
    return bot
  } finally {
    zip.close()
  }
}

function saveCopy(db: Store, bot: Bot) {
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
) {
  const temp = await mkdtemp(join(dataDir, '.work-'))
  const path = join(temp, 'import.zip')
  const created: string[] = []
  let size = 0
  try {
    const limit = new Transform({
      transform(chunk, _encoding, done) {
        size += chunk.length
        if (size > maxZip) done(Error('ZIP 파일은 2 GiB까지 가능합니다.'))
        else done(null, chunk)
      },
    })
    await pipeline(input, limit, createWriteStream(path, { flags: 'wx' }), { signal })
    const bot = await importZip(path, title, join(dataDir, 'uploads'), created, signal)
    signal.throwIfAborted()
    return saveCopy(db, bot)
  } catch (error) {
    for (const file of created) await unlink(file).catch(() => {})
    if (error instanceof z.ZodError || (error instanceof Error && /[가-힣]/.test(error.message))) throw error
    throw Error('작품을 가져오지 못했습니다. ZIP 형식과 파일 손상 여부, 저장 공간을 확인하세요.')
  } finally {
    await rm(temp, { recursive: true, force: true, maxRetries: 3 }).catch(() => {})
  }
}

type Asset = { name: string; path: string; bytes: number }
async function plan(bot: Bot, kind: z.infer<typeof format>, dataDir: string) {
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
          throw Error('작품에 연결된 이미지 파일이 없습니다. 커버, 인물과 내부 이미지를 확인하세요.')
        if (!file.size || file.size > maxText)
          throw Error('이미지 파일의 용량을 확인하세요. 한 장에 32 MiB까지 가능합니다.')
        return { name, path, bytes: file.size }
      }),
    )
    for (const asset of batch) {
      total += asset.bytes
      assets.push(asset)
    }
  }
  const overhead = [...texts.keys(), ...assets.map((a) => a.name)].reduce(
    (n, name) => n + 256 + 2 * Buffer.byteLength(name),
    1024,
  )
  if (total + overhead > maxZip) throw Error('내보낼 작품이 2 GiB를 초과했습니다.')
  return { texts, assets }
}

async function download(res: Response, bot: Bot, kind: z.infer<typeof format>, dataDir: string) {
  const { texts, assets } = await plan(bot, kind, dataDir)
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
      active = createReadStream(asset.path)
      active.on('error', (error) => output.destroy(error))
      done(null, active)
    })
  }
  zip.end()
  await finished
}

export function registerTransfers(app: Express, db: Store, dataDir: string) {
  app.post('/api/works/import', async (req, res) => {
    if (!req.is('application/zip')) return res.status(415).json({ error: '작품 ZIP 파일을 선택하세요.' })
    if (Number(req.headers['content-length']) > maxZip) throw Error('ZIP 파일은 2 GiB까지 가능합니다.')
    const abort = new AbortController()
    res.on('close', () => abort.abort())
    res.json(
      await receiveArchive(
        req,
        typeof req.query.title === 'string' ? req.query.title : '',
        dataDir,
        db,
        abort.signal,
      ),
    )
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
    await plan(botSchema.parse(db.bot(req.params.id)), format.parse(req.body?.format), dataDir)
    res.json({ ok: true })
  })
  app.get('/api/bots/:id/export', async (req, res) => {
    await download(
      res,
      botSchema.parse(db.bot(req.params.id)),
      format.parse(req.query.format ?? 'echo'),
      dataDir,
    )
  })
}
