import { z } from 'zod'
import type { RoomPerson } from '../../shared/characters/people.ts'
import { characterNameKey as key, type Character } from '../../shared/types.ts'
import { localImageUrl } from '../../shared/works/gallery.ts'
import { isUnnamed } from '../memory/mentions.ts'
import type { Store } from '../storage/store.ts'

const npcName = z
  .string()
  .trim()
  .min(1)
  .max(100)
  .regex(/^[^<>\[\]{}|\p{Cc}]+$/u)
  .regex(/[\p{L}\p{N}]/u)
  .refine((value) => !/https?:\/\//i.test(value))

export function roster(store: Store, roomId: string): RoomPerson[] {
  const { prefs, botId } = store.roomSettings(roomId)
  const row = store.db
    .prepare(
      "SELECT json_extract(body,'$.characters') AS people,json_extract(body,'$.title') AS title FROM bots WHERE id=?",
    )
    .get(botId)
  const cast: Character[] = JSON.parse(String(row?.people ?? '[]'))
  const characters = [...cast, ...(prefs.guestCharacters ?? [])]
  const disabled = new Set(prefs.disabledCharacterIds)
  const people: RoomPerson[] = []
  const names = new Map<string, RoomPerson>()
  // Disabled and ambiguous names stay reserved. Neither may become a separate NPC.
  function add(person: RoomPerson, avatar?: string) {
    const normalized = key(person.name)
    const other = names.get(normalized)
    if (other) {
      other.active = false
      person.active = false
    }
    if (avatar && localImageUrl.test(avatar)) person.avatar = avatar
    names.set(normalized, person)
    people.push(person)
  }
  add(
    {
      subject: 'persona:' + (prefs.personaSource?.id ?? key(prefs.userName)),
      name: prefs.userName,
      kind: 'persona',
      active: true,
    },
    prefs.avatar,
  )
  for (const person of characters) {
    add(
      {
        subject: 'cast:' + person.id,
        name: person.name,
        kind: 'cast',
        active: person.enabled !== false && !disabled.has(person.id),
        ...(person.role && { role: person.role }),
      },
      person.avatar,
    )
  }

  // Only name-only relationship endpoints and server-confirmed labels qualify.
  const fallback = key(String(row?.title ?? ''))
  const former = store.formerPersonaNames(roomId)
  function addNpc(label: unknown) {
    const result = npcName.safeParse(label)
    if (!result.success || isUnnamed(result.data)) return
    const normalized = key(result.data)
    if (normalized === fallback || names.has(normalized) || former.has(normalized)) return
    add({ subject: 'npc:' + normalized, name: result.data, kind: 'npc', active: true })
  }
  const endpoints = store.db
    .prepare(`SELECT from_name AS name FROM relationships WHERE room_id=? AND from_id IS NULL
    UNION SELECT to_name AS name FROM relationships WHERE room_id=? AND to_id IS NULL`)
  for (const endpoint of endpoints.iterate(roomId, roomId)) addNpc(endpoint.name)
  const speakers = store.db.prepare(`SELECT speaker.value AS name FROM turns t
    JOIN turn_chunks c ON t.id=c.answer_id, json_each(c.body,'$.unregistered') speaker
    WHERE t.room_id=? AND t.role='assistant' ORDER BY t.position`)
  for (const speaker of speakers.iterate(roomId)) addNpc(speaker.name)
  return people
}
