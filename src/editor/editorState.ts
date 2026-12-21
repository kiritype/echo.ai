import type { Bot } from '../../shared/types.ts'

// Keep selection and scroll keys independent of the labels shown in the editor.
export const sectionGroups = [
  { title: '작품 구성', items: ['기본 정보', '등장인물', '첫 장면'] },
  { title: '대화 규칙', items: ['프롬프트', '로어북'] },
  { title: '연출', items: ['내부 이미지', 'JSX'] },
  { title: '관리', items: ['이력'] },
] as const
export const sections = sectionGroups.map((group) => group.items).flat()
export type Section = (typeof sections)[number]
export const sectionLabels: Record<Section, string> = {
  '기본 정보': '기본 정보',
  등장인물: '등장인물',
  '첫 장면': '첫 장면',
  프롬프트: '작품 프롬프트',
  로어북: '로어북',
  '내부 이미지': '작품 이미지',
  JSX: 'JSX 컴포넌트',
  이력: '변경 이력',
}
export const jsxName = /^[A-Z][a-zA-Z0-9_]*$/

const fields: Record<Exclude<Section, '이력'>, (keyof Bot)[]> = {
  '기본 정보': ['title', 'cover', 'description', 'tags', 'speakerFormat'],
  등장인물: ['characters', 'initialRelations'],
  '첫 장면': ['greeting', 'openings'],
  프롬프트: ['prompt', 'roomDefaults', 'autoImageKeys'],
  로어북: ['lore', 'stateWidget', 'loreIncludeOpening', 'preferLongerNames'],
  '내부 이미지': ['images', 'assets'],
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
      section !== '이력' &&
      fields[section].some((key) =>
        key === 'autoImageKeys'
          ? (draft[key] ?? true) !== (saved[key] ?? true)
          : !sameValue(draft[key] ?? [], saved[key] ?? []),
      ),
  )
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
