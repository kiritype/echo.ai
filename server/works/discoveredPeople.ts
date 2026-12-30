import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import { sameValue } from '../../shared/sameValue.ts'
import {
  characterNameKey as key,
  newActivation,
  type Bot,
  type Character,
  type Memory,
  type Prefs,
  type Room,
} from '../../shared/types.ts'
import type { RecordingChunk } from '../memory/extraction.ts'
import { confirmedAppearance, evidence } from '../memory/mentions.ts'
import { linkHistory } from '../storage/personHistory.ts'
import { checkRoomCast } from './actors.ts'

// Server-only exclusions don't travel in copied preferences or into a work.
export function excludedNames(db: DatabaseSync, roomId: string) {
  const rows = db.prepare("SELECT value FROM rooms,json_each(prefs,'$.excludedAutoNames') WHERE rooms.id=?")
  return new Set(rows.all(roomId).map((row) => String(row.value)))
}

// A client cannot create an automatic origin, and editing an automatic profile
// makes it independent of the dialogue that originally introduced it.
export function keepGuestEdits(previous: Prefs, next: Prefs, excluded: Set<string>) {
  if (!previous.guestCharacters?.length && !next.guestCharacters?.length) return next.guestCharacters
  const before = new Map(previous.guestCharacters?.map((guest) => [guest.id, guest]))
  const guests = next.guestCharacters?.map(({ firstSeenTurn: _, ...guest }) => {
    const old = before.get(guest.id)
    before.delete(guest.id)
    if (!old) return guest
    if (key(old.name) !== key(guest.name)) excluded.add(key(old.name))
    if (
      old.firstSeenTurn &&
      !next.disabledCharacterIds?.includes(guest.id) &&
      !next.guestImages?.some((image) => image.characterId === guest.id) &&
      sameValue(old, { ...guest, firstSeenTurn: old.firstSeenTurn })
    )
      return old
    return guest
  })
  for (const removed of before.values()) {
    excluded.add(key(removed.name))
    for (const alias of removed.speakerAliases ?? []) excluded.add(key(alias))
  }
  return guests
}

function writeGuests(db: DatabaseSync, id: string, guests: Character[]) {
  if (guests.length)
    db.prepare("UPDATE rooms SET prefs=json_set(prefs,'$.guestCharacters',json(?)) WHERE id=?").run(
      JSON.stringify(guests),
      id,
    )
  else db.prepare("UPDATE rooms SET prefs=json_remove(prefs,'$.guestCharacters') WHERE id=?").run(id)
}

export function keepManualLinks(db: DatabaseSync, room: Room, memory: Memory) {
  const guests = room.prefs.guestCharacters
  if (!guests?.some((guest) => guest.firstSeenTurn)) return
  const previous = new Map(room.memory.relations.map((r) => [r.id, r]))
  const linked = new Set<string>()
  for (const relation of memory.relations) {
    if (sameValue(previous.get(relation.id), relation)) continue
    if (relation.fromId) linked.add(relation.fromId)
    if (relation.toId) linked.add(relation.toId)
  }
  if (linked.size)
    writeGuests(
      db,
      room.id,
      guests.map((guest) => (linked.has(guest.id) ? { ...guest, firstSeenTurn: undefined } : guest)),
    )
}

// Run after writing the new version and chunks, inside the same transaction.
// Recheck the latest room because a profile may have changed during recording.
export function registerDiscoveries(
  db: DatabaseSync,
  room: Room,
  bot: Bot,
  former: Set<string>,
  chunks: RecordingChunk[],
) {
  const { id, prefs } = room
  const blocked = excludedNames(db, id)
  blocked.add(key(bot.title))
  blocked.add(key(prefs.userName))
  for (const name of former) blocked.add(name)
  const guests = [...(prefs.guestCharacters ?? [])]
  for (const c of [...bot.characters, ...guests]) {
    blocked.add(key(c.name))
    for (const alias of c.speakerAliases ?? []) blocked.add(key(alias))
  }
  const registrations = new Map<string, string>()
  for (const chunk of chunks) {
    for (const { name, role } of chunk.discoveries ?? []) {
      const normalized = key(name)
      if (blocked.has(normalized) || registrations.has(normalized)) continue
      const guest = {
        id: randomUUID(),
        name,
        role,
        firstSeenTurn: chunk.turn,
        description: '',
        avatar: '',
        portable: true,
        enabled: true,
        ...newActivation(),
      }
      registrations.set(normalized, guest.id)
      guests.push(guest)
    }
  }
  if (!registrations.size) return
  checkRoomCast(bot, { ...prefs, guestCharacters: guests })
  writeGuests(db, id, guests)
  linkHistory(db, id, registrations)
}

// A branch has only its prefix. During an edit a later, unchanged answer can
// still substantiate a name even though summaries after the edit are reset.
export function retainDiscoveries(db: DatabaseSync, room: Room, through: number, edited = false) {
  const guests = room.prefs.guestCharacters
  if (!guests?.some((c) => c.firstSeenTurn && c.firstSeenTurn > through)) return
  const answers: string[] = []
  if (edited) {
    for (const [i, message] of room.messages.entries()) {
      if (message.role === 'assistant' && room.messages[i - 1]?.role === 'user')
        answers.push(answers.length < through ? '' : evidence(message.content))
    }
  }
  const keep: Character[] = []
  const removed = new Set<string>()
  for (const guest of guests) {
    if (!guest.firstSeenTurn || guest.firstSeenTurn <= through) {
      keep.push(guest)
      continue
    }
    let stillPresent = false
    for (let turn = guest.firstSeenTurn; turn <= answers.length; turn++) {
      const verified = confirmedAppearance(answers[turn - 1], guest.name)
      if (!verified) continue
      keep.push({ ...guest, role: verified.role, firstSeenTurn: turn })
      stillPresent = true
      break
    }
    if (!stillPresent) removed.add(guest.id)
  }
  writeGuests(db, room.id, keep)
  linkHistory(db, room.id, new Map(), removed)
}
