import type { DatabaseSync } from 'node:sqlite'
import { characterNameKey as key, type Memory, type TurnChunk } from '../../shared/types.ts'
import { readRelations } from './records.ts'
import { SaveConflict } from './saveConflict.ts'

// The caller owns the transaction across registration, history and room preferences.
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
