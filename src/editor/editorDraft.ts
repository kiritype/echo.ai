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
  if (!draft.title.trim()) return invalid('기본 정보', '제목을 입력하세요.')
  if (!isSpeakerFormat(draft.speakerFormat ?? '')) return invalid('기본 정보', speakerFormatHint)
  if (clean(draft.tags).some((t) => t.length > 100))
    return invalid('기본 정보', '태그는 각각 100자 이내로 입력하세요.')
  for (const opening of openings) {
    if (!opening.title.trim() || !opening.content.trim()) {
      return invalid('첫 장면', '추가 장면의 제목과 첫 메시지를 입력하세요.', '', opening.id)
    }
  }
  const castIds = new Set<string>()
  for (const c of characters) {
    if (!c.name.trim()) return invalid('등장인물', '등장인물의 이름을 입력하세요.', c.id)
    if (castIds.has(c.id)) return invalid('등장인물', '등장인물 ID가 중복됩니다.', c.id)
    castIds.add(c.id)
    if (invalidAliases(c.speakerAliases)) return invalid('등장인물', speakerAliasesHint, c.id)
    if (c.keywords?.some((k) => k.trim().length > 100))
      return invalid('등장인물', '키워드는 각각 100자 이내로 입력하세요.', c.id)
  }
  const dependencyIssue = loreDependencyIssue(lore)
  if (dependencyIssue) return invalid('로어북', dependencyIssue)
  for (const l of lore) {
    const issue = loreIssue(l.title, l.keywords)
    if (issue) return invalid('로어북', issue, l.id)
  }
  const assets = new Set(images.filter((i) => i.retired).map((i) => i.name.trim()))
  for (const i of activeImages) {
    const key = i.name.trim()
    if (!assetName.test(key))
      return invalid(
        '내부 이미지',
        '이미지 이름에는 한글, 영문, 숫자, 밑줄과 하이픈을 사용할 수 있습니다.',
        i.id,
      )
    if (assets.has(key))
      return invalid('내부 이미지', '이미 사용한 참조키입니다. 새 이름을 입력하세요.', i.id)
    assets.add(key)
  }
  const names = new Set<string>()
  for (const c of components) {
    const key = c.name.trim()
    if (!jsxName.test(key))
      return invalid('JSX', '영문 대문자로 시작하고 영문, 숫자, 밑줄로 구성된 이름을 입력하세요.', c.id)
    if (names.has(key)) return invalid('JSX', '컴포넌트 이름이 중복됩니다.', c.id)
    if (c.tuple && !widgetTupleSchema.safeParse(c.tuple).success)
      return invalid(
        'JSX',
        '배열 속성과 필드 이름, 중복 여부, 버전(1 이상 정수)을 확인하세요. 이름은 영문 또는 밑줄로 시작하고 영문·숫자·밑줄만 사용합니다.',
        c.id,
      )
    if (!c.code.trim() || c.code.length > 100000)
      return invalid('JSX', '컴포넌트 코드를 1~100,000자로 입력하세요.', c.id)
    names.add(key)
  }
  if (
    draft.roomDefaults &&
    (!Number.isInteger(defaults.loreBudget) || defaults.loreBudget < 0 || defaults.loreBudget > 32000)
  )
    return invalid('프롬프트', {
      field: 'loreBudget',
      message: '새 채팅의 로어북 한도는 0~32,000자로 정해 주세요.',
    })
  const props = clean(stateWidget?.keywordProps ?? [])
  if (props.length > 32 || props.some((prop) => !/^[A-Za-z_]\w{0,99}$/.test(prop)))
    return invalid('로어북', {
      field: 'keywordProps',
      message:
        '키워드를 읽을 속성 이름을 확인하세요. 영문, 숫자, 밑줄로 된 이름을 32개까지 지정할 수 있습니다.',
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
