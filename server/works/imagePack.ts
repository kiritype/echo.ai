import { createHash } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { crc32 } from 'node:zlib'
import type { Express } from 'express'
import sharp from 'sharp'
import { z } from 'zod'
import { isImageKey } from '../../shared/works/imageKeys.ts'
import { uuidSchema } from '../../shared/validation.ts'
import { checkStillAvif, decodePixels } from '../media/avif.ts'
import { readMedia } from '../media/media.ts'
import type { Store } from '../storage/store.ts'

export const packManifest = 'image-pack.json'
export const maxPackEntries = 50000
export const packPath = /^image-pack\/[a-f0-9]{64}$/
const label = z
  .string()
  .max(1024)
  .regex(/^[^\0\uD800-\uDFFF]*$/u)
export const packSchema = z.strictObject({
  version: z.literal(1),
  entries: z
    .array(
      z.strictObject({
        source: label.min(1),
        name: label,
        key: label,
        role: label.min(1),
        ordinal: z.int().nonnegative(),
        declared: label.optional(),
        hash: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .min(1)
    .max(maxPackEntries),
})
type Entry = z.infer<typeof packSchema>['entries'][number]
type PackFile = { hash: string; mime: string; storage: string; bytes: number }
export type ImagePack = { entries: Entry[]; files: PackFile[] }

export function digest(data: Buffer) {
  return createHash('sha256').update(data).digest('hex')
}

const pngSignature = Buffer.from('89504e470d0a1a0a', 'hex')
function stillPng(data: Buffer) {
  if (!data.subarray(0, 8).equals(pngSignature)) return false
  // libpng can decode just the poster of an APNG. Reject animation chunks
  // and any trailing payload before retaining the entire original file.
  for (let pos = 8; pos + 12 <= data.length;) {
    const size = data.readUInt32BE(pos)
    const type = data.toString('latin1', pos + 4, pos + 8)
    const end = pos + 8 + size
    if (end + 4 > data.length || ['acTL', 'fcTL', 'fdAT'].includes(type)) return false
    if (crc32(data.subarray(pos + 4, end)) !== data.readUInt32BE(end)) return false
    if (type === 'IEND') return !size && end + 4 === data.length
    pos = end + 4
  }
  return false
}

// The supplied name, role and declared format are archival labels, never paths or MIME types.
export async function packImageMime(data: Buffer, hash: string) {
  if (digest(data) !== hash) throw Error('이미지 묶음의 파일과 해시가 일치하지 않습니다.')
  const header = data.toString('latin1', 0, 12)
  const avif = header.slice(4, 8) === 'ftyp'
  const webp =
    header.startsWith('RIFF') && header.endsWith('WEBP') && data.readUInt32LE(4) + 8 === data.length
  if (!avif && !webp && !stillPng(data))
    throw Error('이미지 묶음에는 AVIF, WebP, PNG 파일만 넣을 수 있습니다.')
  const image = sharp(data, { limitInputPixels: 36000000 })
  const info = await image.metadata()
  if (avif) checkStillAvif(data, info)
  else if (info.format !== (webp ? 'webp' : 'png') || (info.pages ?? 1) !== 1)
    throw Error('이미지 묶음에는 정적 이미지만 넣을 수 있습니다.')
  await decodePixels(image)
  return avif ? 'image/avif' : 'image/' + info.format
}

// The owner and its index commit in one transaction. Only a new ZIP import can
// register a pack, and file IDs are local to that pack even for identical bytes.
export function installPack(db: DatabaseSync, owner: string, uuid: string, pack: ImagePack) {
  const id = db.prepare('INSERT INTO image_packs(uuid, bot_id) VALUES(?,?)').run(uuid, owner).lastInsertRowid
  const file = db.prepare(
    'INSERT INTO image_pack_files(pack_id,file_id,hash,storage,mime,bytes) VALUES(?,?,?,?,?,?)',
  )
  const entry =
    db.prepare(`INSERT INTO image_pack_entries(pack_id,file_id,lookup_key,source,name,role,ordinal,declared)
    VALUES(?,?,?,?,?,?,?,?)`)
  const ids = new Map<string, number>()
  pack.files.forEach(({ hash, storage, mime, bytes }, index) => {
    file.run(id, index, hash, storage, mime, bytes)
    ids.set(hash, index)
  })
  for (const item of pack.entries)
    entry.run(
      id,
      ids.get(item.hash)!,
      item.key,
      item.source,
      item.name,
      item.role,
      item.ordinal,
      item.declared ?? null,
    )
}

export function exportPack(db: DatabaseSync, owner: string, uuid: string): ImagePack {
  const pack = db.prepare('SELECT pack_id FROM image_packs WHERE uuid=? AND bot_id=?').get(uuid, owner)
  if (!pack) throw Error('작품에 연결된 이미지 묶음이 없습니다.')
  const files = db
    .prepare('SELECT hash,storage,mime,bytes FROM image_pack_files WHERE pack_id=? ORDER BY file_id')
    .all(pack.pack_id) as PackFile[]
  const entries = db
    .prepare(
      `SELECT lookup_key AS key,source,name,role,ordinal,declared,hash
    FROM image_pack_entries JOIN image_pack_files USING(pack_id,file_id)
    WHERE pack_id=? ORDER BY id`,
    )
    .all(pack.pack_id)
    .map(({ declared, ...row }) => (declared === null ? row : { ...row, declared }))
  return { files, entries: packSchema.parse({ version: 1, entries }).entries }
}

export function registerImagePacks(app: Express, store: Store, dataDir: string, key?: Buffer) {
  app.get('/api/image-packs/:pack/:key', async (req, res) => {
    const { pack, key: label } = req.params
    if (!uuidSchema.safeParse(pack).success || !isImageKey(label)) return res.sendStatus(404)
    // Repeated occurrences of the same image are unambiguous. Two different
    // files for one key are a conflict, never an arbitrary first-match choice.
    const matches = store.db
      .prepare(
        `SELECT hash,storage,mime,bytes FROM image_pack_files
      WHERE (pack_id,file_id) IN (
        SELECT DISTINCT pack_id,file_id FROM image_pack_entries JOIN image_packs USING(pack_id)
        WHERE uuid=? AND lookup_key=? LIMIT 2
      )`,
      )
      .all(pack, label) as PackFile[]
    if (!matches.length) return res.sendStatus(404)
    if (matches.length > 1) return res.sendStatus(409)
    const file = matches[0]
    try {
      const data = await readMedia(dataDir, file.storage, key)
      if (data.length !== file.bytes || digest(data) !== file.hash) return res.sendStatus(404)
      res.type(file.mime).send(data)
    } catch {
      res.sendStatus(404)
    }
  })
}
