import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { lstat, open, readFile, unlink } from 'node:fs/promises'
import { join } from 'node:path'
import express, { type Express, type Response } from 'express'
import sharp from 'sharp'
import { z } from 'zod'
import { BOX_OVERHEAD, openBox, seal } from '../security/cryptoBox.ts'
import { isUploadUrl } from '../../shared/works/gallery.ts'
import { checkStillAvif, decodePixels } from './avif.ts'

const widgetKey = z.string().regex(/^[a-f0-9]{64}$/)

// Use the same logical path for authenticated encryption on every OS.
export async function saveUpload(dataDir: string, data: Buffer, key?: Buffer, format: 'webp' | 'avif' | 'pack' = 'webp') {
  const name = 'uploads/' + randomUUID() + '.' + format
  const path = join(dataDir, name)
  const bytes = key ? seal(key, data, name) : data
  const output = await open(path, 'wx', 0o600)
  try {
    try {
      await output.writeFile(bytes)
    } finally {
      await output.close()
    }
  } catch (error) {
    await unlink(path).catch(() => {})
    throw error
  }
  return name
}

export async function readMedia(dataDir: string, name: string, key?: Buffer) {
  const path = join(dataDir, name)
  const file = await lstat(path)
  if (!file.isFile() || file.size > 32 * 1024 * 1024 + (key ? BOX_OVERHEAD : 0))
    throw Error('미디어 파일을 읽을 수 없습니다.')
  const data = await readFile(path)
  return key ? openBox(key, data, name) : data
}

export async function sendUpload(res: Response, dataDir: string, url: string | undefined, key?: Buffer) {
  res.set('Cache-Control', 'no-store')
  if (!url || !isUploadUrl(url)) return res.sendStatus(404)
  try {
    const image = await readMedia(dataDir, url.slice(1), key)
    res.type(url.endsWith('.avif') ? 'image/avif' : 'image/webp').send(image)
  } catch {
    res.sendStatus(404)
  }
}

export function registerMedia(app: Express, dataDir: string, key?: Buffer) {
  mkdirSync(join(dataDir, 'uploads'), { recursive: true })
  app.get('/uploads/:name', (req, res) => sendUpload(res, dataDir, '/uploads/' + req.params.name, key))
  app.post('/api/upload', express.raw({ type: 'image/*', limit: '10mb' }), async (req, res) => {
    try {
      if (!Buffer.isBuffer(req.body)) throw new Error()
      const image = sharp(req.body, { limitInputPixels: 36000000 })
      const info = await image.metadata()
      if (!['jpeg', 'png', 'webp', 'gif', 'heif'].includes(info.format)) throw new Error()
      if (info.format === 'heif' && info.compression === 'av1') {
        checkStillAvif(req.body, info)
        if (Math.max(info.width, info.height) <= 2560) {
          await decodePixels(image)
          return res.json({ url: '/' + (await saveUpload(dataDir, req.body, key, 'avif')) })
        }
      }
      const data = await image
        .rotate()
        .resize(2560, 2560, { fit: 'inside', withoutEnlargement: true })
        .webp({ quality: 91 })
        .toBuffer()
      res.json({ url: '/' + (await saveUpload(dataDir, data, key)) })
    } catch {
      throw new Error('이미지를 열 수 없습니다. JPG, PNG, WebP, GIF, AVIF 파일을 확인하세요.')
    }
  })
  app.get('/api/widgets/:key', async (req, res) => {
    const name = 'widgets/' + widgetKey.parse(req.params.key) + '.js'
    res.set('Cache-Control', 'no-store')
    try {
      const code = await readMedia(dataDir, name, key)
      res.json({ script: code.toString('utf8') })
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw Error('저장된 위젯을 확인하세요.')
      res.json({ script: null })
    }
  })
}
