import { t, localizeMessage } from '../../i18n/index.ts'
import { actorProfile, type ActorCard, type Expression } from '../../../shared/characters/actors.ts'
import { newActivation } from '../../../shared/types.ts'
import { cleanAliases, invalidAliases, speakerAliasesHint } from '../../../shared/chat/speakers.ts'
import { sameValue } from '../../../shared/sameValue.ts'
import { galleryKey, resolveAssets, type Gallery } from '../../../shared/works/gallery.ts'

export type Edit = (patch: Partial<ActorCard>) => void
export const markdownLimit = 70000

export function actorChanged(saved: ActorCard | undefined, draft: ActorCard) {
  if (!saved || saved.id !== draft.id) return true
  const normalize = (item: ActorCard) => ({
    ...item,
    name: item.name.trim(),
    keywords: [...new Set(item.keywords.map((word) => word.trim()).filter(Boolean))],
    speakerAliases: cleanAliases(item.speakerAliases),
  })
  return !sameValue(normalize(draft), normalize(saved))
}

export function newCard(folderId: string | null): ActorCard {
  return {
    id: crypto.randomUUID(),
    version: 1,
    folderId,
    name: '',
    avatar: '',
    description: '',
    appearance: '',
    personality: '',
    speech: '',
    examples: '',
    ...newActivation(),
    expressions: [],
  }
}

export function duplicate(card: ActorCard): ActorCard {
  return {
    ...card,
    id: crypto.randomUUID(),
    version: 1,
    expressions: card.expressions.map((e) => ({ ...e, id: crypto.randomUUID() })),
  }
}

export function expressionLabel(e: Expression) {
  return [e.emotion.trim(), e.outfit.trim()].filter(Boolean).join(' · ')
}

export function profileAssets(card: ActorCard, gallery: Gallery) {
  const { assets, missing } = resolveAssets(actorProfile(card), gallery.items, card.assets)
  const prior = new Set(card.assets?.map((a) => galleryKey(a.path)))
  const current = new Map(assets.length ? gallery.items.map((i) => [galleryKey(i.path), i.url] as const) : [])
  const changed = assets.filter((a) => current.get(galleryKey(a.path)) !== a.url)
  const replacements = changed.filter((a) => current.has(galleryKey(a.path)))
  const added = assets.filter((a) => !prior.has(galleryKey(a.path)))
  return { assets, missing, changed, replacements, added, current }
}

export type Links = ReturnType<typeof profileAssets>

export function validateDraft(card: ActorCard | undefined, links: Links | undefined) {
  const keywords = card?.keywords.map((k) => k.trim()).filter(Boolean) ?? []
  const missing = card?.expressions.findIndex((e) => !expressionLabel(e)) ?? -1
  const issue = !card?.name.trim()
    ? t('vault.actorValidation.nameRequired')
    : card.description.length > markdownLimit
      ? t('vault.actorValidation.markdownTooLong')
      : !links
        ? t('vault.actorValidation.invalidImages')
        : keywords.length > 50 || keywords.some((k) => k.length > 100)
          ? t('vault.actorValidation.keywordLimit')
          : missing >= 0
            ? t('vault.actorValidation.expressionRequired', missing + 1)
            : ''
  return {
    keywords,
    issue: issue || (invalidAliases(card?.speakerAliases) ? localizeMessage(speakerAliasesHint) : ''),
  }
}
