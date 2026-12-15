import type { Bot } from '../shared.ts'

export const sections = [
  '기본 정보',
  '등장인물',
  '프롬프트',
  '첫 장면',
  '내부 이미지',
  '로어북',
  'JSX',
  '이력',
] as const
export type Section = (typeof sections)[number]
export const jsxName = /^[A-Z][a-zA-Z0-9_]*$/

const fields: Record<Exclude<Section, '이력'>, (keyof Bot)[]> = {
  '기본 정보': ['title', 'cover', 'description', 'tags'],
  등장인물: ['characters', 'initialRelations'],
  프롬프트: ['prompt', 'roomDefaults', 'stateWidget', 'loreIncludeOpening', 'preferLongerNames'],
  '첫 장면': ['greeting', 'openings'],
  '내부 이미지': ['images', 'assets'],
  로어북: ['lore'],
  JSX: ['components'],
}

// Draft updates retain references to unchanged items, including large galleries.
function sameValue(left: unknown, right: unknown): boolean {
  if (left === right) return true
  if (Array.isArray(left) && Array.isArray(right)) {
    return left.length === right.length && left.every((item, index) => sameValue(item, right[index]))
  }
  if (!left || !right || typeof left !== 'object' || typeof right !== 'object') return false
  if (Array.isArray(left) || Array.isArray(right)) return false
  // The server reorders object keys and omits optional fields when writing a revision.
  const a = left as Record<string, unknown>
  const b = right as Record<string, unknown>
  return (
    Object.keys(a).every((key) => sameValue(a[key], b[key])) &&
    Object.keys(b).every((key) => Object.hasOwn(a, key) || b[key] === undefined)
  )
}

export function changes(draft: Bot, saved: Bot) {
  return sections.filter(
    (section) =>
      section !== '이력' && fields[section].some((key) => !sameValue(draft[key] ?? [], saved[key] ?? [])),
  )
}

export function previewSize(total: number, available: number, preferred: number | null) {
  const min = 280
  const max = Math.max(min, Math.min(680, Math.floor(available) - 400))
  const width = Math.max(min, Math.min(max, Math.round(preferred ?? total * 0.35)))
  return { min, max, width }
}

// Match the normalization and Latin word boundaries used by the context builder.
export function keywordHits(text: string, keywords: string[]) {
  const normalize = (s: string) => s.normalize('NFKC').trim().replace(/\s+/gu, ' ').toLowerCase()
  const source = normalize(text)
  return keywords.filter((word) => {
    const key = normalize(word)
    if (!key) return false
    for (let i = source.indexOf(key); i !== -1; i = source.indexOf(key, i + 1)) {
      if (/^[a-z0-9_]/.test(key) && /[a-z0-9_]/.test(source.charAt(i - 1))) continue
      if (/[a-z0-9_]$/.test(key) && /[a-z0-9_]/.test(source.charAt(i + key.length))) continue
      return true
    }
    return false
  })
}
