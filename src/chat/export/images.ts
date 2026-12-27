import { t } from '../../i18n/index.ts'
import { localImageUrl } from '../../../shared/works/gallery.ts'
import { imageKeyIssue, isImagePackUrl } from '../../../shared/works/imageKeys.ts'
import { localFetch } from '../../shared/api/api.ts'
import { imageTypes } from '../../shared/api/files.ts'
import type { BookImage, ImageSource, Transcript } from './book.ts'

const reply = /^\/api\/reply-images\/[0-9a-f-]{36}\/(?:0|[1-9]\d{0,5})$/

// Export only Echo's own image routes, with the same cookie and remote-image
// permission checks as the conversation. Never fetch a message URL directly.
export function imagePath({ path, external }: ImageSource, allowExternal: boolean) {
  if (!path) return
  if (external ? allowExternal && reply.test(path) : localImageUrl.test(path) || isImagePackUrl(path))
    return path
}

class SessionExpired extends Error {}
class PackError extends Error {}

async function loadImage(path: string, signal: AbortSignal): Promise<BookImage> {
  const response = await localFetch(path, { signal, redirect: 'error', mode: 'same-origin' })
  if (response.status === 401 || response.status === 423)
    throw new SessionExpired(t('chat.exportSessionExpired'))
  if (!response.ok) {
    if (isImagePackUrl(path)) throw new PackError(imageKeyIssue(response.status))
    throw Error()
  }
  const blob = await response.blob()
  signal.throwIfAborted()
  if (!imageTypes.includes(blob.type) || !blob.size) throw Error()

  // Normalize animated formats, orientation and transparency to a still image.
  // Release the full-size bitmap before moving on to the next illustration.
  const url = URL.createObjectURL(blob)
  const img = new Image()
  const canvas = document.createElement('canvas')
  try {
    img.src = url
    await img.decode()
    signal.throwIfAborted()
    const scale = Math.min(1, 2560 / Math.max(img.naturalWidth, img.naturalHeight))
    const width = (canvas.width = Math.max(1, Math.round(img.naturalWidth * scale)))
    const height = (canvas.height = Math.max(1, Math.round(img.naturalHeight * scale)))
    const ctx = canvas.getContext('2d', { alpha: false })
    if (!ctx) throw Error()
    ctx.fillStyle = '#fff'
    ctx.fillRect(0, 0, width, height)
    ctx.drawImage(img, 0, 0, width, height)
    const frame = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.92))
    if (!frame || (frame.type !== 'image/jpeg' && frame.type !== 'image/png')) throw Error()
    return { width, height, mime: frame.type, bytes: new Uint8Array(await frame.arrayBuffer()) }
  } finally {
    URL.revokeObjectURL(url)
    img.removeAttribute('src')
    canvas.width = canvas.height = 0
  }
}

export type MissingImage = { position: number; reason: string; retry: boolean }

export async function collectImages(
  transcript: Transcript,
  images: Map<string, BookImage>,
  allowExternal: boolean,
  signal: AbortSignal,
  progress: (current: number, total: number) => void,
  load = loadImage,
) {
  const pending = [...transcript.sources].filter(([key]) => !images.has(key))
  const queue = pending.values()
  const failures = new Map<string, Omit<MissingImage, 'position'>>()
  let complete = 0

  async function worker() {
    for (const [key, source] of queue) {
      signal.throwIfAborted()
      const path = imagePath(source, allowExternal)
      if (!path) {
        const reason = source.external && !allowExternal ? '외부 이미지 표시 꺼짐' : source.reason
        failures.set(key, { reason: reason || '연결된 이미지 없음', retry: false })
      } else {
        try {
          const image = await load(path, signal)
          signal.throwIfAborted()
          images.set(key, image)
        } catch (err) {
          signal.throwIfAborted()
          if (err instanceof SessionExpired) throw err
          failures.set(key, {
            reason: err instanceof PackError ? err.message : '이미지를 불러올 수 없음',
            retry: true,
          })
        }
      }
      progress(++complete, pending.length)
    }
  }

  await Promise.all(Array.from({ length: Math.min(2, pending.length) }, worker))
  const missing: MissingImage[] = []
  transcript.messages.forEach(({ parts }, i) => {
    for (const part of parts) {
      if (part.kind !== 'image') continue
      const issue = failures.get(part.key)
      if (issue) missing.push({ position: i + 1, ...issue })
    }
  })
  return missing
}
