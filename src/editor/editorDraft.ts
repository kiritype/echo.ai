import { t, localizeMessage } from '../i18n/index.ts'
import type { Bot } from '../../shared/types.ts'
import { defaultLoreBudget } from '../../shared/defaults.ts'
import {
  cleanAliases,
  invalidAliases,
  isSpeakerFormat,
  speakerAliasesHint,
  speakerFormatHint,
} from '../../shared/chat/speakers.ts'
import { scopedWorkAssets } from '../../shared/works/workAssets.ts'
import { loreDependencyIssue } from '../../shared/works/lore.ts'
import { widgetTupleSchema } from '../../shared/widgets/widgetTuple.ts'
import { cleanLore, loreIssue } from './lore/loreFiles.ts'
import { jsxName, type Section } from './editorState.ts'

export type DraftProps = { draft: Bot; edit: (patch: Partial<Bot>) => void }
export type SettingError = { field: 'loreBudget' | 'keywordProps'; message: string }

export const assetName = /^[가-힣a-zA-Z0-9_-]+$/
const clean = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))]

export function roomDefaults(draft: Bot) {
  return draft.roomDefaults ?? { loreBudget: defaultLoreBudget, summaryGuide: '' }
}

export function validateDraft(draft: Bot, activeImages: Bot['images']) {
  const { characters, lore, images, components, stateWidget } = draft
  const openings = draft.openings ?? []
  const defaults = roomDefaults(draft)
  function invalid(section: Section, message: string | SettingError, id = '', sceneId?: string) {
    return { section, message, id, sceneId }
  }
  if (!draft.title.trim()) return invalid('기본 정보', t('editor.validation.titleRequired'))
  if (!isSpeakerFormat(draft.speakerFormat ?? ''))
    return invalid('기본 정보', localizeMessage(speakerFormatHint))
  if (clean(draft.tags).some((t) => t.length > 100))
    return invalid('기본 정보', t('editor.validation.tagTooLong'))
  for (const opening of openings) {
    if (!opening.title.trim() || !opening.content.trim()) {
      return invalid('첫 장면', t('editor.validation.openingIncomplete'), '', opening.id)
    }
  }
  const castIds = new Set<string>()
  for (const c of characters) {
    if (!c.name.trim()) return invalid('등장인물', t('editor.validation.characterNameRequired'), c.id)
    if (castIds.has(c.id)) return invalid('등장인물', t('editor.validation.duplicateCharacterId'), c.id)
    castIds.add(c.id)
    if (invalidAliases(c.speakerAliases))
      return invalid('등장인물', localizeMessage(speakerAliasesHint), c.id)
    if (c.keywords?.some((k) => k.trim().length > 100))
      return invalid('등장인물', t('editor.validation.keywordTooLong'), c.id)
  }
  const dependencyIssue = loreDependencyIssue(lore)
  if (dependencyIssue) return invalid('로어북', localizeMessage(dependencyIssue))
  for (const l of lore) {
    const issue = loreIssue(l.title, l.keywords)
    if (issue) return invalid('로어북', issue, l.id)
  }
  const assets = new Set(images.filter((i) => i.retired).map((i) => i.name.trim()))
  for (const i of activeImages) {
    const key = i.name.trim()
    if (!assetName.test(key)) return invalid('내부 이미지', t('editor.validation.invalidImageName'), i.id)
    if (assets.has(key)) return invalid('내부 이미지', t('editor.validation.duplicateReferenceKey'), i.id)
    assets.add(key)
  }
  const names = new Set<string>()
  for (const c of components) {
    const key = c.name.trim()
    if (!jsxName.test(key)) return invalid('JSX', t('editor.validation.invalidComponentName'), c.id)
    if (names.has(key)) return invalid('JSX', t('widgets.duplicateComponentName'), c.id)
    if (c.tuple && !widgetTupleSchema.safeParse(c.tuple).success)
      return invalid('JSX', t('editor.validation.invalidArraySchema'), c.id)
    if (!c.code.trim() || c.code.length > 100000)
      return invalid('JSX', t('editor.validation.invalidComponentLength'), c.id)
    names.add(key)
  }
  if (
    draft.roomDefaults &&
    (!Number.isInteger(defaults.loreBudget) || defaults.loreBudget < 0 || defaults.loreBudget > 32000)
  )
    return invalid('프롬프트', {
      field: 'loreBudget',
      message: t('editor.validation.invalidLoreLimit'),
    })
  const props = clean(stateWidget?.keywordProps ?? [])
  if (props.length > 32 || props.some((prop) => !/^[A-Za-z_]\w{0,99}$/.test(prop)))
    return invalid('로어북', {
      field: 'keywordProps',
      message: t('editor.validation.invalidKeywordAttributes'),
    })
}

export function prepareDraft(bot: Bot, draft: Bot) {
  const { characters, lore, images, components, stateWidget } = draft
  const openings = draft.openings ?? []
  return scopedWorkAssets({
    id: bot.id,
    sourceId: bot.sourceId,
    title: draft.title.trim(),
    tags: clean(draft.tags),
    description: draft.description,
    cover: draft.cover,
    prompt: draft.prompt,
    speakerFormat: draft.speakerFormat || undefined,
    imagePack: bot.imagePack,
    autoImageKeys: draft.autoImageKeys,
    assets: draft.assets,
    roomDefaults: draft.roomDefaults,
    loreIncludeOpening: draft.loreIncludeOpening,
    preferLongerNames: draft.preferLongerNames,
    stateWidget: stateWidget && {
      name: stateWidget.name.trim(),
      keywordProps: clean(stateWidget.keywordProps ?? []),
    },
    greeting: draft.greeting,
    openings: openings.map((opening) => ({
      ...opening,
      title: opening.title.trim(),
    })),
    initialRelations: draft.initialRelations?.filter(
      (r) => characters.some((c) => c.id === r.fromId) && characters.some((c) => c.id === r.toId),
    ),
    characters: characters.map((c) => ({
      ...c,
      name: c.name.trim(),
      speakerAliases: cleanAliases(c.speakerAliases),
      keywords: c.keywords && clean(c.keywords),
    })),
    lore: lore.map(cleanLore),
    images: images.map((i) => ({ ...i, name: i.name.trim() })),
    components: components.map((c) => ({ ...c, name: c.name.trim() })),
  })
}
