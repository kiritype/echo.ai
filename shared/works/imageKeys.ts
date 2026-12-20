// A key is an opaque, case-sensitive label within one immutable work pack.
// Never interpret it as a URL, a filesystem path or a gallery alias.
export function isImageKey(key: string) {
  return key.length <= 200 && /^[\p{L}\p{N}_-]+(?:\.[\p{L}\p{N}_-]+){1,2}$/u.test(key)
}

export function imagePackUrl(pack: string | undefined, key: string) {
  if (pack && /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(pack) && isImageKey(key))
    return '/api/image-packs/' + pack + '/' + encodeURIComponent(key)
}

export function isImagePackUrl(path: string) {
  const match = /^\/api\/image-packs\/([^/]+)\/([^/]+)$/.exec(path)
  if (!match) return false
  try {
    return imagePackUrl(match[1], decodeURIComponent(match[2])) === path
  } catch {
    return false
  }
}

export function widgetPackKey(value: unknown) {
  if (typeof value !== 'string') return
  const key = /^<img="([^"]+)">$/.exec(value)?.[1] ?? value.replace(/^asset:/, '')
  if (isImageKey(key)) return key
}

export function imageKeyIssue(status: number) {
  if (status === 409) return '같은 키에 서로 다른 이미지가 연결되어 있습니다.'
  if (status === 404) return '등록되지 않은 이미지 키입니다.'
  return '이미지를 불러올 수 없습니다.'
}
