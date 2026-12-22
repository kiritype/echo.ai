import type { DatabaseSync } from 'node:sqlite'
import { sameValue } from '../../shared/sameValue.ts'
import { z } from 'zod'
import { actorProfile, retireExpression, type ActorLibrary } from '../../shared/characters/actors.ts'
import { combinedBot } from '../../shared/characters/cast.ts'
import { characterNameKey, type Bot, type Prefs } from '../../shared/types.ts'
import {
  asset,
  bindings,
  botSchema,
  portrait,
  speakerAliases,
  titleSchema,
  uuidSchema,
} from '../storage/schema.ts'
import { checkAssetConflicts, resolveAssets } from '../../shared/works/gallery.ts'

const distinct = (rows: { id: string }[]) => new Set(rows.map((row) => row.id)).size === rows.length
const duplicate = '중복된 항목 ID가 있습니다.'
const detail = z.string().max(4000)
const label = z.string().trim().max(60)
const expression = z
  .object({
    id: uuidSchema,
    url: asset,
    outfit: label,
    emotion: label,
    description: z.string().max(500),
  })
  .refine((e) => e.emotion || e.outfit, '표정이나 의상을 입력하세요.')
const card = z.object({
  id: uuidSchema,
  version: z.int().nonnegative(),
  folderId: uuidSchema.nullable(),
  name: titleSchema,
  avatar: portrait,
  description: z.string().max(70000),
  assets: bindings.optional(),
  appearance: detail,
  personality: detail,
  speech: detail,
  examples: detail,
  includeName: z.boolean().optional(),
  keywords: z.array(titleSchema).max(50),
  speakerAliases,
  always: z.boolean(),
  scanTurns: z.int().min(1).max(20),
  includeOpening: z.boolean(),
  expressions: z.array(expression).max(100).refine(distinct, duplicate),
})
const library = z.object({
  revision: z.int().positive(),
  folders: z.array(z.object({ id: uuidSchema, name: titleSchema.max(20) })).refine(distinct, duplicate),
  items: z.array(card).refine(distinct, duplicate),
}) satisfies z.ZodType<ActorLibrary>

export function readActors(db: DatabaseSync): ActorLibrary {
  const row = db.prepare('SELECT body FROM actor_library WHERE id=1').get()
  return row ? JSON.parse(String(row.body)) : { revision: 1, folders: [], items: [] }
}

// Call within the normal Store transaction so protected stores get an encrypted snapshot.
export function saveActors(db: DatabaseSync, input: unknown): ActorLibrary {
  const next = library.parse(input)
  const current = readActors(db)
  if (current.revision !== next.revision)
    throw Error('보관함이 변경되었습니다. 다시 열어 최신 내용을 확인하세요.')
  const names = new Set(next.folders.map((f) => characterNameKey(f.name)))
  if (names.size !== next.folders.length) throw Error('같은 이름의 폴더가 있습니다.')
  const ids = new Set(next.folders.map((f) => f.id))
  const existing = new Map(current.items.map((c) => [c.id, c]))
  for (const item of next.items) {
    if (item.folderId !== null && !ids.has(item.folderId)) throw Error('선택한 폴더를 찾을 수 없습니다.')
    const before = existing.get(item.id)
    if (item.assets) item.assets = resolveAssets(actorProfile(item), item.assets).assets
    item.version = before?.version ?? 1
    if (before && !sameValue({ ...item, folderId: before.folderId }, before)) item.version++
  }
  if (sameValue(next, current)) return current
  next.revision++
  db.prepare('INSERT OR REPLACE INTO actor_library(id,body) VALUES(1,?)').run(JSON.stringify(next))
  return next
}

export const guestChangeSchema = z.object({
  baseUpdated: z.int(),
  guestCharacters: botSchema.shape.characters,
  guestImages: botSchema.shape.images,
})

// Also retain old keys when the author restores an earlier work revision.
export function preserveExpressions(previous: Bot['images'], incoming: Bot['images']) {
  const images = [...incoming]
  const byName = new Map(images.map((i) => [i.name, i]))
  const ids = new Set(images.map((i) => i.id))
  for (const image of previous) {
    if (!image.expressionId && !image.retired) continue
    const found = byName.get(image.name)
    if (found) {
      if (found.url !== image.url) throw Error('이전 대화에서 쓰던 표정 키입니다. 다른 참조키를 선택하세요.')
    } else {
      const retired = retireExpression(image)
      if (ids.has(retired.id)) retired.id = crypto.randomUUID()
      images.push(retired)
    }
  }
  return images
}

// Check both directions: a later work edit can also collide with an existing room-only actor.
export function checkRoomCast(bot: Bot, prefs: Prefs) {
  const people = [...bot.characters, ...(prefs.guestCharacters ?? [])]
  checkAssetConflicts([bot.assets, ...people.map((c) => c.assets)])
  if (people.some((c) => c.portable && characterNameKey(c.name) === characterNameKey(prefs.userName)))
    throw Error('보관함에서 추가한 캐릭터와 페르소나의 이름이 겹칩니다. 다른 이름을 사용하세요.')
  if (!prefs.guestCharacters?.length && !prefs.guestImages?.length) return
  if (!distinct(people)) throw Error('작품과 채팅방 전용 인물의 ID가 겹칩니다.')
  const images = [...bot.images, ...(prefs.guestImages ?? [])]
  if (!distinct(images) || new Set(images.map((i) => i.name)).size !== images.length)
    throw Error('작품과 채팅방의 이미지 키가 겹칩니다. 다른 참조키를 사용하세요.')
}

export function withGuests(bot: Bot, prefs: Prefs, change: z.infer<typeof guestChangeSchema>): Prefs {
  const { guestCharacters } = change
  for (const c of guestCharacters) {
    if (c.assets) c.assets = resolveAssets([c.description, c.role].join('\n'), c.assets).assets
  }
  const ids = new Set(guestCharacters.map((c) => c.id))
  const guestImages = preserveExpressions(prefs.guestImages ?? [], change.guestImages)
  // Only explicit NPC registration can introduce a guest without a vault source.
  // Editing that same guest cannot link it to an unrelated vault card.
  const local = new Set(prefs.guestCharacters?.filter((c) => !c.actorSource).map((c) => c.id))
  if (
    guestCharacters.some(
      (c) => !c.portable || c.enabled === false || (local.has(c.id) ? c.actorSource : !c.actorSource),
    ) ||
    guestImages.some((i) => (i.retired ? !!i.characterId : !i.characterId || !ids.has(i.characterId)))
  )
    throw Error('이 채팅방에 추가한 캐릭터와 표정 연결을 확인하세요.')
  const next = { ...prefs, guestCharacters, guestImages }
  checkRoomCast(bot, next)
  const known = new Set(combinedBot(bot, next).characters.map((c) => c.id))
  next.disabledCharacterIds = prefs.disabledCharacterIds?.filter((id) => known.has(id))
  return next
}
