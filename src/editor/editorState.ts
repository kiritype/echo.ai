import type { Bot } from '../../shared/types.ts'
import { sameValue } from '../../shared/sameValue.ts'
import type { MessageKey } from '../i18n/index.ts'

// Keep selection and scroll keys independent of the labels shown in the editor.
export const sectionGroups = [
  { title: 'editor.section.composition', items: ['기본 정보', '등장인물', '첫 장면'] },
  { title: 'editor.section.rules', items: ['프롬프트', '로어북'] },
  { title: 'editor.section.presentation', items: ['내부 이미지', 'JSX'] },
  { title: 'editor.section.management', items: ['이력'] },
] as const
export const sections = sectionGroups.map((group) => group.items).flat()
export type Section = (typeof sections)[number]
export const sectionLabels: Record<Section, MessageKey> = {
  '기본 정보': 'common.basicInfo',
  등장인물: 'library.cast',
  '첫 장면': 'common.openingScene',
  프롬프트: 'usage.storyPrompt',
  로어북: 'common.lorebook',
  '내부 이미지': 'editor.section.images',
  JSX: 'editor.section.components',
  이력: 'editor.section.history',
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
