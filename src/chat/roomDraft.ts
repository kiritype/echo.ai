import type { MemorySnapshot, Prefs, Room } from '../../shared/types.ts'
import type { ReadingRoom } from '../../shared/chat/transcriptPage.ts'
import { sameValue } from '../../shared/sameValue.ts'
import { ConflictError } from '../shared/api/api.ts'

// The room timestamp also changes for new replies. Compare only what the
// editor actually changed, retaining server additions and deletions by ID.
function comparison() {
  let conflict = false
  function field<T>(original: T, local: T, latest: T) {
    if (sameValue(original, local)) return latest
    if (!sameValue(original, latest) && !sameValue(local, latest)) conflict = true
    return local
  }
  function rows<T extends { id: string }>(original: T[], local: T[], latest: T[]) {
    if (sameValue(original, latest)) return local
    if (sameValue(original, local)) return latest
    const before = new Map(original.map((row) => [row.id, row]))
    const edits = new Map(local.map((row) => [row.id, row]))
    const current = new Map(latest.map((row) => [row.id, row]))
    const result: T[] = []
    for (const id of new Set([...edits.keys(), ...current.keys()])) {
      const item = field(before.get(id), edits.get(id), current.get(id))
      if (item) result.push(item)
    }
    return result
  }
  return { field, rows, conflict: () => conflict }
}

// A slow save or the initial recent-page request can complete after the job.
export function latestRoom(current: ReadingRoom | undefined, incoming: ReadingRoom) {
  if (
    current?.id === incoming.id &&
    (current.updated > incoming.updated || (current.updated === incoming.updated && incoming.partial))
  )
    return current
  return incoming
}

type Session = Pick<Room, 'title' | 'prefs'>
export function mergeSession(base: Session, draft: Session, room: Session) {
  const { field, rows, conflict } = comparison()
  const prefs = { ...room.prefs }
  function apply<K extends keyof Prefs>(key: K) {
    // Cast changes have their own endpoints and never belong to /prefs.
    if (key === 'guestCharacters' || key === 'guestImages' || key === 'disabledCharacterIds') return
    if (key === 'notes') prefs.notes = rows(base.prefs.notes, draft.prefs.notes, room.prefs.notes)
    else prefs[key] = field(base.prefs[key], draft.prefs[key], room.prefs[key])
  }
  for (const key of Object.keys({ ...base.prefs, ...draft.prefs })) apply(key as keyof Prefs)
  const title = field(base.title, draft.title, room.title)
  return { prefs, title, conflict: conflict() }
}

type Guests = Pick<Prefs, 'guestCharacters' | 'guestImages'>
export function mergeGuests(base: Guests, draft: Guests, latest: Guests) {
  const { rows, conflict } = comparison()
  const guestCharacters = rows(
    base.guestCharacters ?? [],
    draft.guestCharacters ?? [],
    latest.guestCharacters ?? [],
  )
  const guestImages = rows(base.guestImages ?? [], draft.guestImages ?? [], latest.guestImages ?? [])
  return { guestCharacters, guestImages, conflict: conflict() }
}

export function mergeMemory(
  base: MemorySnapshot,
  draft: MemorySnapshot,
  room: MemorySnapshot,
  restore = false,
) {
  const { field, rows, conflict } = comparison()
  const original = base.memory
  const local = draft.memory
  const latest = room.memory
  if (restore) {
    // Loading a historical snapshot is an explicit replacement, including
    // its cursor. Never treat an intervening automatic summary as unchanged.
    const changed = !sameValue(original, latest) || base.processed !== room.processed
    return { memory: local, processed: draft.processed, conflict: changed }
  }
  if (original === latest) return { memory: local, processed: room.processed, conflict: false }
  // Discovery can bind an existing name to a new character ID while its label
  // is being edited. Carry over only the binding confirmed on that same row.
  const latestLinks = new Map(latest.relations.map((r) => [r.id, r]))
  const originalLinks = new Map(original.relations.map((r) => [r.id, r]))
  function withBindings(relations: typeof original.relations) {
    if (original.relations === latest.relations) return relations
    return relations.map((row) => {
      const fresh = latestLinks.get(row.id)
      const before = originalLinks.get(row.id)
      if (!fresh || !before) return row
      const fromId =
        row.fromId ??
        (!before.fromId && before.from === fresh.from && row.from === fresh.from ? fresh.fromId : undefined)
      const toId =
        row.toId ?? (!before.toId && before.to === fresh.to && row.to === fresh.to ? fresh.toId : undefined)
      return fromId === row.fromId && toId === row.toId ? row : { ...row, fromId, toId }
    })
  }
  const memory = {
    summary: field(original.summary, local.summary, latest.summary),
    facts: rows(original.facts, local.facts, latest.facts),
    relations: rows(withBindings(original.relations), withBindings(local.relations), latest.relations),
  }
  return { memory, processed: room.processed, conflict: conflict() }
}

// A reply may have committed between rendering the editor and submitting.
// Retry a non-overlapping edit once. A real conflict keeps the editor mounted.
export async function saveRoomEdit<T>(
  room: Room,
  draft: T,
  write: (target: Room, value: T) => Promise<void>,
  rebase: (fresh: Room) => T & { conflict: boolean },
  refresh: () => Promise<Room>,
) {
  try {
    await write(room, draft)
  } catch (e) {
    if (!(e instanceof ConflictError)) throw e
    const fresh = await refresh()
    if (fresh.id !== room.id || fresh.updated <= room.updated) throw e
    const next = rebase(fresh)
    if (next.conflict) throw e
    try {
      await write(fresh, next)
    } catch (retryError) {
      if (retryError instanceof ConflictError) await refresh()
      throw retryError
    }
  }
}
