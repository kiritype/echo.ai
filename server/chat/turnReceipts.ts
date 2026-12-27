import type { DatabaseSync } from 'node:sqlite'
import type { TokenReceipt } from '../../shared/chat/tokenReceipt.ts'
import type { MemoryChanges, MemorySnapshot } from '../../shared/types.ts'
import { currentFact } from '../../shared/types.ts'

// Read the two original versions only on demand. The receipt never duplicates
// their contents. Later edits and rollbacks cannot change the recorded delta.
export function memoryChanges(db: DatabaseSync, roomId: string, revision: number): MemoryChanges | undefined {
  const versions = db
    .prepare('SELECT id,value,pos FROM versions WHERE owner=? AND id<=? ORDER BY id DESC LIMIT 2')
    .all('room:' + roomId, revision)
  const [current, prior] = versions
  if (current?.id !== revision || !prior) return
  const before = (JSON.parse(String(prior.value)) as MemorySnapshot).memory
  const after = (JSON.parse(String(current.value)) as MemorySnapshot).memory
  const facts = new Map(before.facts.map((f) => [f.id, f]))
  const endedFacts = after.facts
    .filter((f) => {
      const old = facts.get(f.id)
      return old && currentFact(old) && f.validUntil !== undefined
    })
    .map((f) => f.content)
  const pendingFacts = after.facts.filter((f) => f.pending && !facts.has(f.id)).map((f) => f.content)
  const relations = new Map(before.relations.map((r) => [r.id, r]))
  return {
    invalidated: Number(current.pos) < 0,
    summary: after.summary,
    summaryChanged: before.summary !== after.summary,
    facts: after.facts.filter((f) => !facts.has(f.id) && currentFact(f)).map((f) => f.content),
    ...(endedFacts.length && { endedFacts }),
    ...(pendingFacts.length && { pendingFacts }),
    relations: after.relations.flatMap(({ id, from, to, label, detail }) => {
      const old = relations.get(id)
      return old && old.label === label && old.detail === detail ? [] : [{ from, to, label, detail }]
    }),
  }
}

// A greeting, a failed attempt or a summary has no answer it can own.
const answers = `SELECT a.id, a.position FROM turns a
  JOIN turns q ON q.room_id=a.room_id AND q.position=a.position-1 AND q.role='user'
  WHERE a.room_id=? AND a.role='assistant'`

export function linkAnswer(db: DatabaseSync, roomId: string, receipt: TokenReceipt): TokenReceipt {
  if (receipt.failed || receipt.kind === 'memory') return receipt
  const row = db.prepare(answers + ' AND a.position=?').get(roomId, receipt.position)
  if (!row) return { ...receipt, detached: true }
  const version = db.prepare('SELECT id FROM answer_versions WHERE answer_id=? AND selected=1').get(row.id)
  return { ...receipt, messageId: String(row.id), answerVersionId: String(version?.id ?? row.id) }
}

// Old releases could only append or replace at the same position. Resolve their
// positional receipts before a deleted answer's position can be reused. GET stays read-only.
export function roomReceipts(db: DatabaseSync, roomId: string, deletingAnswer?: string) {
  const rows = db.prepare('SELECT id,body FROM token_receipts WHERE room_id=? ORDER BY id DESC').all(roomId)
  const entries = rows.map(({ body }) => JSON.parse(String(body)) as TokenReceipt)
  const starts = new Set<number>()
  const ambiguous = new Set<number>()
  for (const { kind, failed, detached, position, messageId } of entries) {
    if (kind !== 'chat' || failed || detached || messageId) continue
    if (starts.has(position)) ambiguous.add(position)
    starts.add(position)
  }
  let legacy: Map<number, string> | undefined
  const update = deletingAnswer && db.prepare('UPDATE token_receipts SET body=? WHERE id=?')
  return entries.map((saved, i) => {
    if (saved.failed || saved.kind === 'memory' || saved.detached) return saved
    let entry = saved
    if (!entry.messageId) {
      legacy ??= new Map(
        db
          .prepare(answers)
          .all(roomId)
          .map((r) => [Number(r.position), String(r.id)]),
      )
      const id = legacy.get(saved.position)
      entry =
        id && !ambiguous.has(saved.position) ? { ...saved, messageId: id } : { ...saved, detached: true }
    }
    if (deletingAnswer && entry.messageId === deletingAnswer) entry = { ...entry, detached: true }
    if (update && entry !== saved) update.run(JSON.stringify(entry), rows[i].id)
    return entry
  })
}
