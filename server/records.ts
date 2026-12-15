import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { Bot, Memory, MemorySnapshot } from '../shared.ts'
import { uuidSchema } from './schema.ts'

export function importedBot(bot: Bot): Bot {
  if (uuidSchema.safeParse(bot.id).success) return bot
  return { ...bot, id: randomUUID(), sourceId: bot.sourceId ?? bot.id }
}

// Old branches reused their parent's item IDs. Keep one mapping per room across
// its current state and every revision, including items that were later removed.
export function snapshotMapper(used?: Set<string>) {
  const ids = new Map<string, string>()
  function rekey<T extends { id: string }>(kind: string, item: T): T {
    const key = kind + ':' + item.id
    let id = ids.get(key)
    if (!id) {
      const preserve = used && !used.has(item.id) && uuidSchema.safeParse(item.id).success
      id = preserve ? item.id : randomUUID()
      ids.set(key, id)
      used?.add(id)
    }
    return { ...item, id }
  }
  return ({ processed, memory }: MemorySnapshot): MemorySnapshot => ({
    processed,
    memory: {
      summary: memory.summary,
      facts: memory.facts.map((item) => rekey('fact', item)),
      relations: memory.relations.map((item) => rekey('relation', item)),
    },
  })
}

export function readMemory(db: DatabaseSync, roomId: string, summary: string): Memory {
  const facts = db
    .prepare('SELECT id,content,keywords,pinned FROM memories WHERE room_id=? ORDER BY position')
    .all(roomId)
    .map(({ id, content, keywords, pinned }) => ({
      id: String(id),
      content: String(content),
      keywords: JSON.parse(String(keywords)),
      pinned: Boolean(pinned),
    }))
  const relations = db
    .prepare(
      'SELECT id,from_name AS "from",to_name AS "to",label,detail FROM relationships WHERE room_id=? ORDER BY position',
    )
    .all(roomId) as Memory['relations']
  return { summary, facts, relations: relations.map((r) => ({ ...r })) }
}

// The caller owns the transaction. Current items are fully replaced in order,
// keeping unchanged identifiers. The version log retains historical snapshots.
export function writeMemory(db: DatabaseSync, roomId: string, { memory, processed }: MemorySnapshot) {
  db.prepare('UPDATE rooms SET summary=?,processed=? WHERE id=?').run(memory.summary, processed, roomId)
  db.prepare('DELETE FROM memories WHERE room_id=?').run(roomId)
  db.prepare('DELETE FROM relationships WHERE room_id=?').run(roomId)
  const fact = db.prepare(
    'INSERT INTO memories(id,room_id,position,content,keywords,pinned) VALUES(?,?,?,?,?,?)',
  )
  memory.facts.forEach((f, i) =>
    fact.run(f.id, roomId, i, f.content, JSON.stringify(f.keywords), Number(f.pinned)),
  )
  const relation = db.prepare(
    'INSERT INTO relationships(id,room_id,position,from_name,to_name,label,detail) VALUES(?,?,?,?,?,?,?)',
  )
  memory.relations.forEach((r, i) => relation.run(r.id, roomId, i, r.from, r.to, r.label, r.detail))
}
