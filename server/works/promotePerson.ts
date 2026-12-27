import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { characterNameKey as key, newActivation, type Memory, type TurnChunk } from '../../shared/types.ts'
import { titleSchema } from '../../shared/validation.ts'
import { isUnnamed } from '../memory/mentions.ts'
import { readRelations } from '../storage/records.ts'
import { SaveConflict, type Store } from '../storage/store.ts'
import { roster } from './people.ts'
import { checkRoomCast, readActors, saveActors } from './actors.ts'

const fields = {
  subject: z.string().min(1).max(2048),
  name: titleSchema,
  description: z.string().max(70000).default(''),
  baseUpdated: z.int(),
}
const command = z.discriminatedUnion('target', [
  z.strictObject({ ...fields, target: z.literal('room'), role: z.string().max(3000).default('') }),
  z.strictObject({ ...fields, target: z.literal('vault'), role: z.literal('').optional() }),
])

// Keep the IDs, dates and directions of old edges when a guest is registered.
// Undo just that binding when a branch/retry no longer contains its first appearance.
export function linkHistory(
  db: DatabaseSync,
  roomId: string,
  registrations: ReadonlyMap<string, string>,
  removed: ReadonlySet<string> = new Set(),
) {
  if (!registrations.size && !removed.size) return
  function endpoint(id: string | undefined, name: string) {
    return id ? (removed.has(id) ? undefined : id) : registrations.get(key(name))
  }
  function bind(r: Memory['relations'][number]) {
    const from = endpoint(r.fromId, r.from)
    const to = endpoint(r.toId, r.to)
    if (from === r.fromId && to === r.toId) return false
    r.fromId = from
    r.toId = to
    return true
  }
  const update = db.prepare('UPDATE relationships SET from_id=?,to_id=? WHERE room_id=? AND id=?')
  for (const r of readRelations(db, roomId)) {
    if (bind(r)) update.run(r.fromId ?? null, r.toId ?? null, roomId, r.id)
  }
  const versions = db.prepare(
    "SELECT id,json_extract(value,'$.memory.relations') AS relations FROM versions WHERE owner=? AND json_type(value,'$.memory.relations')='array'",
  )
  const revise = db.prepare(
    "UPDATE versions SET value=json_set(value,'$.memory.relations',json(?)) WHERE id=?",
  )
  for (const row of versions.iterate('room:' + roomId)) {
    const relations: Memory['relations'] = JSON.parse(String(row.relations))
    let changed = false
    for (const r of relations) if (bind(r)) changed = true
    if (changed) revise.run(JSON.stringify(relations), row.id)
  }

  // Only the recorder's explicit unregistered labels may become participants.
  const chunks = db.prepare(`SELECT c.answer_id,c.body FROM turn_chunks c JOIN turns t ON t.id=c.answer_id
    WHERE t.room_id=? AND (json_type(c.body,'$.unregistered')='array'
      OR (? AND json_type(c.body,'$.participants')='array'))`)
  const save = db.prepare('UPDATE turn_chunks SET body=? WHERE answer_id=?')
  for (const row of chunks.iterate(roomId, Number(removed.size > 0))) {
    const chunk: TurnChunk = JSON.parse(String(row.body))
    const people = chunk.participants ?? []
    const labels = chunk.unregistered ?? []
    if (!labels.some((label) => registrations.has(key(label))) && !people.some((p) => removed.has(p.id)))
      continue
    const next = people.filter((p) => !removed.has(p.id))
    const pending = people.filter((p) => removed.has(p.id)).map((p) => p.label)
    for (const label of labels) {
      const id = registrations.get(key(label))
      if (!id) pending.push(label)
      else {
        if (people.some((p) => key(p.label) === key(label) && p.id !== id))
          throw new SaveConflict('같은 이름에 다른 인물이 연결되어 있습니다. 인물을 확인하세요.')
        next.push({ label, id })
      }
    }
    chunk.participants = next.length ? next : undefined
    chunk.unregistered = pending.length ? pending : undefined
    save.run(JSON.stringify(chunk), row.answer_id)
  }
}

// The caller holds the write transaction across validation, registration and refresh.
export function promotePerson(store: Store, roomId: string, input: unknown) {
  const cmd = command.parse(input)
  const { name, description, subject, target, baseUpdated } = cmd
  if (!store.roomUnchanged({ id: roomId, updated: baseUpdated }))
    throw new SaveConflict('채팅방이 변경되거나 삭제되었습니다. 인물 목록을 다시 확인하세요.')
  const room = store.roomSettings(roomId)
  const person = roster(store, roomId).find((p) => p.subject === subject)
  if (!person?.active || person.kind !== 'npc' || person.name !== name || isUnnamed(name))
    throw new SaveConflict('등록할 인물을 확인할 수 없습니다. 인물 목록을 다시 확인하세요.')
  const bot = store.bot(room.botId)
  if (key(name) === key(bot.title) && !bot.characters.some((c) => !c.portable))
    throw new SaveConflict('작품 제목을 대신 사용하는 인물은 등록할 수 없습니다.')

  const id = randomUUID()
  const profile = { id, name, description, avatar: '', ...newActivation() }
  if (target === 'vault') {
    // Copy only the confirmed public profile, never memory, images or room metadata.
    const library = readActors(store.db)
    if (library.items.some((item) => key(item.name) === key(name) && item.description === description))
      throw new SaveConflict('같은 이름과 설명의 캐릭터가 이미 보관함에 있습니다.')
    library.items.push({
      ...profile,
      version: 1,
      folderId: null,
      appearance: '',
      personality: '',
      speech: '',
      examples: '',
      expressions: [],
    })
    saveActors(store.db, library)
    return { target, id }
  }

  const guest = { ...profile, role: cmd.role, enabled: true, portable: true }
  const prefs = { ...room.prefs, guestCharacters: [...(room.prefs.guestCharacters ?? []), guest] }
  checkRoomCast(bot, prefs)
  linkHistory(store.db, roomId, new Map([[key(name), id]]))
  store.savePrefs(room, room.title, prefs)
  return { target, id, room: store.room(roomId) }
}
