import type { DatabaseSync } from 'node:sqlite'
import type { Memory, RelationEvent } from '../shared.ts'

type Relation = Memory['relations'][number]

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
