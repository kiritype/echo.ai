import type { DatabaseSync } from 'node:sqlite'
import {
  characterNameKey,
  type Character,
  type Memory,
  type RelationEvent,
  type Room,
} from '../../shared/types.ts'
import { bindRelations, relationPair, sameEndpoint } from '../../shared/characters/characterNames.ts'

type Relation = Memory['relations'][number]

// Manual edits can include past participants who have since left or changed
// names. Only accept a missing ID/name pair if this same edge used it before.
export function manualRelations(db: DatabaseSync, room: Room, people: Character[], memory: Memory): Memory {
  const userName = room.prefs.userName ?? ''
  const byId = new Map(people.map((p) => [p.id, characterNameKey(p.name)]))
  const castNames = new Set(byId.values())
  const known = new Set<string>()
  const endpoint = (edge: string, id: string | undefined, name: string) => JSON.stringify([edge, id, name])
  function remember(relations: Relation[]) {
    for (const r of relations) {
      known.add(endpoint(r.id, r.fromId, r.from))
      known.add(endpoint(r.id, r.toId, r.to))
    }
  }
  remember(room.memory.relations)
  let historyLoaded = false
  function wasRecorded(edge: string, id: string | undefined, name: string) {
    const key = endpoint(edge, id, name)
    if (!known.has(key) && !historyLoaded) {
      const rows = db.prepare(
        "SELECT json_extract(value, '$.memory.relations') AS relations FROM versions WHERE owner=?",
      )
      for (const row of rows.iterate('room:' + room.id)) remember(JSON.parse(String(row.relations)))
      historyLoaded = true
    }
    return known.has(key)
  }
  function check(edge: string, id: string | undefined, name: string) {
    const keyName = characterNameKey(name)
    if (id ? byId.get(id) === keyName : !castNames.has(keyName) || keyName === characterNameKey(userName))
      return
    if (!wasRecorded(edge, id, name)) throw Error('관계에 기록할 인물을 목록에서 다시 선택하세요.')
  }
  const next = bindRelations(memory, people, userName)
  const pairs = new Set<string>()
  for (const [i, r] of next.relations.entries()) {
    // A name deliberately left unbound in the original must not attach to a
    // later namesake just because another field in the snapshot was edited.
    const original = memory.relations[i]
    if (r.fromId && !original.fromId && wasRecorded(r.id, undefined, r.from)) delete r.fromId
    if (r.toId && !original.toId && wasRecorded(r.id, undefined, r.to)) delete r.toId
    check(r.id, r.fromId, r.from)
    check(r.id, r.toId, r.to)
    if (sameEndpoint(r)) throw Error('서로 다른 두 인물을 선택하세요.')
    const key = relationPair(r)
    if (pairs.has(key)) throw Error('같은 방향의 관계가 중복됩니다.')
    pairs.add(key)
  }
  return next
}

export function relationTimeline(db: DatabaseSync, roomId: string): RelationEvent[] {
  // Positions count messages. The opening may be absent and a summary can stop mid-exchange.
  const turnAt = [0]
  const messages = db.prepare('SELECT role FROM turns WHERE room_id = ? ORDER BY position')
  for (const row of messages.iterate(roomId)) {
    turnAt.push(turnAt[turnAt.length - 1] + Number(row.role === 'user'))
  }

  const versions = db.prepare(`
    SELECT id, date, note, pos, json_extract(value, '$.memory.relations') AS relations
    FROM versions WHERE owner = ? AND pos >= 0 ORDER BY id
  `)
  const events: RelationEvent[] = []
  let before = new Map<string, Relation>()
  for (const row of versions.iterate('room:' + roomId)) {
    const note = String(row.note)
    const position = Number(row.pos)
    const relations: Relation[] = JSON.parse(String(row.relations))
    const after = new Map(relations.map((r) => [r.id, r]))
    for (const key of new Set([...before.keys(), ...after.keys()])) {
      const previous = before.get(key) ?? null
      const current = after.get(key) ?? null
      if (
        previous &&
        current &&
        previous.from === current.from &&
        previous.to === current.to &&
        previous.fromId === current.fromId &&
        previous.toId === current.toId &&
        previous.label === current.label &&
        previous.detail === current.detail
      )
        continue
      events.push({
        id: Number(row.id),
        date: Number(row.date),
        note,
        position,
        turn: turnAt[position],
        previous,
        current,
      })
    }
    before = after
  }
  return events.reverse()
}
