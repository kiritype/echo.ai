import type { Bot } from '../types.ts'
import { loreSource } from './lore.ts'

// A gallery URL is a local alias, never a filesystem path.
export type AssetBinding = { path: string; url: string }
export type GalleryItem = AssetBinding & { id: string }
export type Gallery = {
  revision: number
  folders: string[]
  items: GalleryItem[]
  usage: Record<string, string[]>
}

export const galleryKey = (path: string) => path.normalize('NFC').toLowerCase()
// Gallery aliases can keep the author's extension. Only these stored URLs resolve to image bytes.
export const localImageUrl = /^\/(?:uploads\/[\w-]+\.(?:webp|avif)|art\/[\w-]+\.webp)$/
export const isUploadUrl = (url: string) => url.startsWith('/uploads/') && localImageUrl.test(url)
export const imageFile = /\.(?:png|webp|jpg|jpeg|avif|gif)$/i

export function pathIssue(path: string) {
  if (!path || path.length > 512) return '경로는 1~512자로 입력하세요.'
  for (const part of path.split('/')) {
    if (!part || part === '.' || part === '..' || part.trim() !== part || part.endsWith('.'))
      return '빈 이름, 앞뒤 공백, 끝의 마침표는 사용할 수 없습니다.'
    if (part.length > 160) return '폴더와 파일 이름은 각각 160자 이내로 입력하세요.'
    if (/[\\:*?"<>|%#\[\]{}\x00-\x1f\x7f]/u.test(part))
      return '이름에 사용할 수 없는 문자가 있습니다. \\ : * ? " < > | % # [ ] { }'
  }
  return ''
}

export function assetPath(path: string) {
  return (
    '/images/' +
    path.replace(/[\s()&'`]/gu, (c) =>
      encodeURIComponent(c).replace(/[()']/g, (x) => '%' + x.charCodeAt(0).toString(16).toUpperCase()),
    )
  )
}

export function imageMarkdown(path: string) {
  return '![](' + assetPath(path) + ')'
}

export function workAssetText(bot: Bot) {
  return [
    bot.prompt,
    bot.greeting,
    ...(bot.openings ?? []).map((o) => o.content),
    ...bot.lore.map(loreSource),
  ].join('\n')
}

// Only recognize explicit asset references. Code placeholders match one path
// segment and cannot turn into a catch-all search across the user's library.
const token =
  /^(?:복장코드|의상코드|상황코드|표정코드|감정코드|캐릭터코드|\{(?:복장코드|의상코드|상황코드|표정코드|감정코드|캐릭터코드|character|outfit|emotion|scene|code)\})$/i
function template(path: string) {
  const parts = galleryKey(path).split('/')
  const filename = parts.pop()!
  const extension = filename.match(imageFile)?.[0] ?? ''
  const fields = [...parts, filename.slice(0, -extension.length)]
  if (!fields.some((s) => token.test(s)) || !parts.length || token.test(fields[0])) return
  if (pathIssue(fields.map((s) => (token.test(s) ? '1' : s)).join('/') + extension)) return
  return (input: string) => {
    const key = galleryKey(input)
    if (!key.endsWith(extension)) return false
    const values = key.slice(0, -extension.length).split('/')
    return (
      fields.length === values.length &&
      fields.every((value, i) => (token.test(value) ? !!values[i] : value === values[i]))
    )
  }
}

// Absolute loopback URLs copied from another session still mean this app's
// gallery. Never fetch against the supplied host or port.
const address = /^(?:asset:|(?:http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)?\/images\/)/i
export function localImagePath(src: string) {
  const prefix = src.match(address)?.[0]
  if (!prefix) return
  try {
    const path = decodeURIComponent(src.slice(prefix.length)).normalize('NFC')
    if (imageFile.test(path) && !pathIssue(path)) return path
  } catch {
    /* bad percent escape */
  }
}

const references =
  /(?<![^\s(<"'=：:`])(?:asset:|(?:http:\/\/(?:localhost|127\.0\.0\.1)(?::\d{1,5})?)?\/images\/)[^\s<>")`]{1,4800}?\.(?:png|webp|jpe?g|gif|avif)(?=$|[\s>"'),。`])/giu

// Suppress local image instructions in the generated context only.
export function withoutGalleryImages(text: string) {
  return text.replace(references, '').replace(/!\[([^\]\n]*)\]\(\)/g, '$1')
}
export function referencedPaths(text: string) {
  const paths = new Set<string>()
  for (const match of text.matchAll(references)) {
    const raw = match[0].replace(address, '')
    try {
      const path = decodeURIComponent(raw).normalize('NFC')
      if (imageFile.test(path)) paths.add(path)
    } catch {
      /* malformed percent escapes cannot identify an image */
    }
  }
  return [...paths]
}

export function resolveAssets(text: string, items: AssetBinding[], previous: AssetBinding[] = []) {
  const found = new Map<string, AssetBinding>()
  const missing: string[] = []
  const paths = referencedPaths(text)
  if (paths.length) {
    const available = new Map<string, AssetBinding>()
    for (const item of [...items, ...previous]) available.set(galleryKey(item.path), item)
    const include = ({ path, url }: AssetBinding) => found.set(galleryKey(path), { path, url })
    for (const path of paths) {
      const exact = available.get(galleryKey(path))
      if (exact) {
        include(exact)
        continue
      }
      const match = template(path)
      let any = false
      if (match)
        for (const item of available.values()) {
          if (!match(item.path)) continue
          include(item)
          any = true
        }
      if (!any) missing.push(path)
    }
  }
  return { assets: [...found.values()], missing }
}

export function checkAssetConflicts(lists: (AssetBinding[] | undefined)[]) {
  const known = new Map<string, string>()
  for (const list of lists)
    for (const binding of list ?? []) {
      const key = galleryKey(binding.path)
      if (known.has(key) && known.get(key) !== binding.url)
        throw Error(
          '같은 경로에 다른 이미지가 연결돼 있습니다. 사본을 업데이트하거나 경로를 바꿔 주세요. ' +
            binding.path,
        )
      known.set(key, binding.url)
    }
}

export function displayAssets(bot: Bot, includeCharacters = true) {
  return [
    ...(bot.assets ?? []),
    ...(includeCharacters
      ? bot.characters.flatMap((c) =>
          c.enabled !== false && c.expressionMode !== 'off' ? (c.assets ?? []) : [],
        )
      : []),
  ]
}
