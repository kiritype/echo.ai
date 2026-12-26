import { t, localizeMessage } from '../../i18n/index.ts'
import { localFetch } from './api.ts'

export const imageTypes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif', 'image/avif']
export const imageAccept = [...imageTypes, '.avif'].join(',')

export function uploadType(file: File) {
  if (imageTypes.includes(file.type)) return file.type
  // Some file pickers have no MIME mapping for AVIF. The server still verifies the bytes.
  if ((!file.type || file.type === 'application/octet-stream') && /\.avif$/i.test(file.name))
    return 'image/avif'
}

export async function upload(file: File) {
  const type = uploadType(file)
  if (!type || !file.size || file.size > 10 * 1024 * 1024) {
    throw new Error(t('gallery.invalidUpload'))
  }
  const response = await localFetch('/api/upload', {
    method: 'POST',
    headers: { 'Content-Type': type },
    body: file,
  })
  const data = await response.json()
  if (!response.ok || !data.url) throw new Error(localizeMessage(data.error) || t('gallery.uploadFailed'))
  return data.url as string
}

export function downloadJSON(title: string, section: string, text: string) {
  const file = new Blob([text], { type: 'application/json;charset=utf-8' })
  const link = document.createElement('a')
  link.href = URL.createObjectURL(file)
  link.download =
    (title.trim() || 'echo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '-' + section + '.json'
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}
