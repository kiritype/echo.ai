import { activationKeywords, characterNameKey, type Bot, type Character, type VaultSource } from '../types.ts'
import { displayNames } from '../../labs/namesakes/logic.ts'
import { releaseCharacterLore } from '../works/lore.ts'
import { galleryKey, resolveAssets, type AssetBinding } from '../works/gallery.ts'
import { renderNames } from '../chat/names.ts'

export type Expression = { id: string; outfit: string; emotion: string; description: string; url: string }
export type ActorCard = VaultSource & {
  assets?: AssetBinding[]
  folderId: string | null
  name: string
  avatar: string
  description: string
  appearance: string
  personality: string
  speech: string
  examples: string
  includeName?: boolean
  keywords: string[]
  speakerAliases?: string[]
  always: boolean
  scanTurns: number
  includeOpening: boolean
  expressions: Expression[]
}
export type ActorLibrary = {
  revision: number
  folders: { id: string; name: string }[]
  items: ActorCard[]
}
export type ActorOptions = {
  name: string
  group: string
  role: string
  expressionMode: 'auto' | 'off'
}

export function actorProfile(card: ActorCard) {
  const sections = [
    ['', card.description],
    ['외모', card.appearance],
    ['성격', card.personality],
    ['말투', card.speech],
    ['대사 예시', card.examples],
  ]
  return sections
    .filter(([, value]) => value.trim())
    .map(([label, value]) => (label ? '[' + label + '] ' + value.trim() : value))
    .join('\n')
}

// Searching the library must not add speaker aliases to prompt activation rules.
export function matchesActor(card: ActorCard | Character, label: string | undefined, term: string) {
  if (!term) return true
  const profile = 'appearance' in card ? actorProfile(card) : card.description
  return [card.name, label ?? '', ...(card.speakerAliases ?? []), ...(card.keywords ?? []), profile].some(
    (text) => characterNameKey(text).includes(term),
  )
}

export function renderSelf(text: string, name: string) {
  return renderNames(text, { self: name })
}

// Conservative fallback for works with their own output grammar. This is a hint,
// not a parser of arbitrary prose or a guarantee about the model's output.
export function allowsExpressions(bot: Bot) {
  if (
    /(?:이미지|그림|사진|일러스트|표정|img)[^\n.]{0,25}(?:금지|없[이음]|않|안\s*됨|넣지|쓰지|하지\s*마|제외|불가)|(?:텍스트|글|서술|문장)\s*만|(?:no|without|never (?:use|show))\s+(?:any\s+)?images?|text[- ]only/i.test(
      bot.prompt,
    )
  )
    return false
  if (
    /{{img::|!\[.*?\]\((?:asset:|\/images\/|http:\/\/(?:127\.0\.0\.1|localhost)(?::\d+)?\/images\/)/i.test(
      bot.prompt,
    )
  )
    return true
  return (
    !bot.components.some((c) => c.name === 'Asset') &&
    !/\b(?:JSX|JSON|XML)\b|<Asset\b|(?:전용|지정된?)\s*(?:이미지|출력)\s*(?:양식|형식)/i.test(bot.prompt)
  )
}

export function actorWarnings(card: ActorCard) {
  const text = [card.description, card.appearance, card.personality, card.speech, card.examples].join('\n')
  const warnings: string[] = []
  if (/{{char}}/i.test(text))
    warnings.push('{{char}}는 작품 제목으로 바뀝니다. 이 캐릭터의 이름은 {{self}}를 쓰세요.')
  if (
    /(?:시스템|프롬프트|이전 지시|출력 형식|모든 응답|반드시 출력|ignore (?:all|previous)|system prompt|{{img::|<Asset\b)/i.test(
      text,
    )
  )
    warnings.push('공통 지시나 출력 형식이 섞여 있습니다. 인물의 성격과 말투 위주로 정리해 주세요.')
  return warnings
}

export function checkActor(
  bot: Bot,
  card: ActorCard,
  options: ActorOptions,
  userName?: string,
  replaceId?: string,
  distinguishNamesakes = false,
) {
  const errors: string[] = []
  const warnings = actorWarnings(card)
  const name = characterNameKey(options.name)
  const others = bot.characters.filter((c) => c.id !== replaceId)
  if (!name || options.name.trim().length > 100) errors.push('이름은 1~100자로 입력하세요.')
  if (userName && characterNameKey(userName) === name)
    errors.push('페르소나와 이름이 겹칩니다. 다른 이름을 사용하세요.')
  if (others.some((c) => c.actorSource?.id === card.id))
    warnings.push('이 원본에서 가져온 사본이 이미 있습니다.')
  const triggers = new Set(
    activationKeywords({ name: options.name, includeName: card.includeName, keywords: card.keywords }).map(
      characterNameKey,
    ),
  )
  const overlaps = others.filter((c) =>
    activationKeywords(c).some((word) => triggers.has(characterNameKey(word))),
  )
  if (overlaps.length) {
    const labels = displayNames(bot.characters, distinguishNamesakes, userName)
    warnings.push(
      '이름이나 호출어가 겹쳐 함께 등장할 수 있습니다. ' +
        overlaps
          .slice(0, 4)
          .map((c) => labels.get(c.id))
          .join(', '),
    )
  }
  if (userName && characterNameKey(userName) !== name && triggers.has(characterNameKey(userName)))
    warnings.push('페르소나 이름이 호출어에 포함되어 있습니다.')
  const text = actorProfile(card) + '\n' + options.role
  if (
    (/1\s*인칭|first[- ]person/i.test(text) && /3\s*인칭|third[- ]person/i.test(bot.prompt)) ||
    (/3\s*인칭|third[- ]person/i.test(text) && /1\s*인칭|first[- ]person/i.test(bot.prompt))
  )
    warnings.push('작품과 캐릭터의 서술 시점이 다릅니다. 작품의 시점을 우선합니다.')
  const allowed = allowsExpressions(bot)
  if (!allowed && (card.expressions.length || card.assets?.length))
    warnings.push('작품의 이미지 제한 또는 전용 출력 형식 때문에 표정 안내를 보내지 않습니다.')
  return { errors, warnings, imagesAllowed: allowed && options.expressionMode !== 'off' }
}

type Image = Bot['images'][number]
export function retireExpression(image: Image): Image {
  return { id: image.id, name: image.name, url: image.url, retired: true }
}

export function removeActor(bot: Bot, id: string): Bot {
  return {
    ...bot,
    characters: bot.characters.filter((c) => c.id !== id),
    lore: releaseCharacterLore(bot.lore, id),
    images: bot.images.map((i) => (i.characterId === id ? retireExpression(i) : i)),
    initialRelations: bot.initialRelations?.filter((r) => r.fromId !== id && r.toId !== id),
  }
}

// A snapshot contains no messages, relationships or mutable link to another room.
// An image key is immutable once it appears in chat. Replacing a file gets a fresh key.
export function insertActor(bot: Bot, card: ActorCard, options: ActorOptions, replaceId?: string): Bot {
  const problem = checkActor(bot, card, options, undefined, replaceId).errors[0]
  if (problem) throw Error(problem)
  const old = bot.characters.find((c) => c.id === replaceId)
  if (replaceId && old?.actorSource?.id !== card.id) throw Error('사본의 원본을 확인해 주세요.')
  const id = old?.id ?? crypto.randomUUID()
  const roleAssets = resolveAssets(options.role, old?.assets ?? []).assets
  const assets = new Map(
    [...roleAssets, ...(card.assets ?? [])].map(({ path, url }) => [galleryKey(path), { path, url }]),
  )
  const person: Character = {
    id,
    portable: true,
    assets: assets.size ? [...assets.values()] : undefined,
    actorSource: { id: card.id, version: card.version },
    name: options.name.trim(),
    group: options.group.trim() || undefined,
    role: options.role.trim(),
    expressionMode: options.expressionMode,
    description: actorProfile(card),
    avatar: card.avatar,
    enabled: old?.enabled ?? true,
    always: card.always,
    ...(card.includeName !== undefined && { includeName: card.includeName }),
    keywords: [...card.keywords],
    ...(card.speakerAliases?.length && { speakerAliases: [...card.speakerAliases] }),
    scanTurns: card.scanTurns,
    includeOpening: card.includeOpening,
  }
  const images: Image[] = []
  const keys = new Set(bot.images.map((i) => i.name))
  const expressions = new Map(card.expressions.map((e) => [e.id, e]))
  function attach(e: Expression, prior?: Image) {
    let name = prior?.name
    if (!name) {
      do {
        name = 'actor_' + crypto.randomUUID().replaceAll('-', '').slice(0, 16)
      } while (keys.has(name))
      keys.add(name)
    }
    images.push({
      id: prior?.id ?? crypto.randomUUID(),
      characterId: id,
      expressionId: e.id,
      name,
      url: e.url,
      description: [e.outfit, e.emotion, e.description].filter(Boolean).join(' · '),
    })
  }
  for (const image of bot.images) {
    if (image.characterId !== id || !image.expressionId || image.retired) {
      images.push(image)
      continue
    }
    const e = expressions.get(image.expressionId)
    if (!e || e.url !== image.url) images.push(retireExpression(image))
    else {
      attach(e, image)
      expressions.delete(e.id)
    }
  }
  for (const e of expressions.values()) attach(e)
  return {
    ...bot,
    images,
    characters: old ? bot.characters.map((c) => (c.id === id ? person : c)) : [...bot.characters, person],
  }
}
