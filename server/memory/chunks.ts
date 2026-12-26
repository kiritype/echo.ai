import type { DatabaseSync } from 'node:sqlite'
import type { ContextChunk, Memory, Room, Turn, TurnChunk } from '../../shared/types.ts'
import { defaultSummaryLength } from '../../shared/defaults.ts'
import { characterNameKey as normalize, currentFact, factKey } from '../../shared/types.ts'
import { withoutGalleryImages } from '../../shared/works/gallery.ts'
import { localKeywords } from './recallRank.ts'
import { effectiveFacts } from './facts.ts'
import { ambiguousNames, plainFacts, plainNames } from './recallPeople.ts'
import { narrative } from '../chat/transcript.ts'

export type ChunkRow = Turn & { id: string; chunk: string | null }

export function plain(value: string) {
  return withoutGalleryImages(narrative(value))
    .replace(/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|\{\{img::[^}\n]*\}\}|https?:\/\/[^\s<>"']+/giu, ' ')
    .replace(/\s+/gu, ' ')
    .trim()
}

// No model call or transcript rewrite for existing rooms, a failed recording or a manual interval.
// Keep both sides and the end of the reply, where the outcome of the scene often appears.
function localChunk(turn: number, input: string, answer: string, limit: number): TurnChunk {
  const question = plain(input)
  const response = plain(answer)
  function excerpt(text: string, size: number) {
    if (text.length <= size) return text
    const edge = Math.floor((size - 1) / 2)
    return (
      text.slice(0, edge).replace(/[\uD800-\uDBFF]$/, '') +
      '…' +
      text.slice(-edge).replace(/^[\uDC00-\uDFFF]/, '')
    )
  }
  const start = excerpt(question, Math.floor(limit / 3))
  const end = excerpt(response, limit - start.length - 3)
  const summary = [start, end].filter(Boolean).join(' → ')
  return {
    turn,
    source: 'local',
    summary,
    keywords: localKeywords(summary),
    characters: [],
    factIds: [],
    relations: [],
  }
}

// Materialize exactly one view per completed exchange. Greeting and a pending input never get a chunk.
export function readChunks(rows: ChunkRow[], memory: Memory, limit = defaultSummaryLength, priorTurns = 0) {
  const factsByTurn = new Map<number, string[]>()
  for (const fact of memory.facts) {
    if (!fact.validFrom || fact.manual) continue
    const ids = factsByTurn.get(fact.validFrom) ?? []
    ids.push(fact.id)
    factsByTurn.set(fact.validFrom, ids)
  }
  const currentIds = new Set(memory.facts.map((f) => f.id))
  const chunks: TurnChunk[] = []
  let turn = priorTurns
  for (const [i, input] of rows.entries()) {
    if (input.role !== 'user') continue
    turn++
    const answer = rows[i + 1]
    if (answer?.role !== 'assistant') continue
    const chunk: TurnChunk = answer.chunk
      ? JSON.parse(answer.chunk)
      : localChunk(turn, input.content, answer.content, limit)
    chunk.turn = turn
    chunk.factIds = [
      ...new Set([...chunk.factIds.filter((id) => currentIds.has(id)), ...(factsByTurn.get(turn) ?? [])]),
    ]
    chunks.push(chunk)
  }
  return chunks
}

// Called inside the same transaction as the memory revision and its receipt.
export function recordChunks(db: DatabaseSync, room: Room, chunks: TurnChunk[]) {
  if (!chunks.length) return
  const byTurn = new Map(chunks.map((chunk) => [chunk.turn, chunk]))
  const put = db.prepare(
    'INSERT INTO turn_chunks(answer_id,body) VALUES(?,?) ON CONFLICT(answer_id) DO UPDATE SET body=excluded.body',
  )
  let turn = 0
  for (const [i, message] of room.messages.entries()) {
    if (message.role !== 'user') continue
    const chunk = byTurn.get(++turn)
    if (!chunk || room.messages[i + 1]?.role !== 'assistant') continue
    const id = room.messageIds?.[i + 1]
    if (!id) throw new Error('기억을 연결할 답변이 없습니다.')
    put.run(id, JSON.stringify(chunk))
    byTurn.delete(turn)
  }
  if (byTurn.size) throw new Error('기억의 턴 번호와 대화가 일치하지 않습니다.')
}

export function copyChunks(db: DatabaseSync, roomId: string, source: Room, original: Memory, copied: Memory) {
  const facts = new Map(original.facts.map((f, i) => [f.id, copied.facts[i].id]))
  const rows = db
    .prepare(
      `SELECT dst.id,c.body FROM turns src JOIN turn_chunks c ON c.answer_id=src.id
     JOIN turns dst ON dst.room_id=? AND dst.position=src.position
     WHERE src.room_id=? AND dst.role='assistant'`,
    )
    .all(roomId, source.id)
  const put = db.prepare('INSERT INTO turn_chunks(answer_id,body) VALUES(?,?)')
  for (const row of rows) {
    const chunk: TurnChunk = JSON.parse(String(row.body))
    chunk.factIds = chunk.factIds.flatMap((id) => facts.get(id) ?? [])
    put.run(row.id, JSON.stringify(chunk))
  }
}

// Resolve the fact links against the precise snapshot being sent (including the retry prefix).
export function contextChunks(
  chunks: TurnChunk[],
  memory: Memory,
  through: number,
  participants: ReadonlyMap<string, { id?: string; name?: string; enabled?: boolean } | boolean>,
  distinguishNamesakes = false,
  render?: (text: string) => string,
  excludedTitle?: string,
): ContextChunk[] {
  const records = chunks.filter((chunk) => chunk.turn <= through)
  const display = new Map(participants)
  const ambiguous = distinguishNamesakes ? new Set<string>() : ambiguousNames(participants)
  if (!distinguishNamesakes) {
    // A renamed or muted actor may be absent from the active directory.
    // Only strip their old code if the saved binding confirms the ID prefix.
    for (const record of records) {
      for (const { label, id } of record.participants ?? []) {
        if (display.has(label)) continue
        const match = /^(.+) \[([^\]]{1,6}?)(?:-\d+)?\]$/u.exec(label)
        if (match && match[2] === id.slice(0, 6)) {
          display.set(label, { name: match[1], id })
          ambiguous.add(normalize(label))
        }
      }
    }
  }
  const cleanLabel = (text: string) => (ambiguous.size ? plainNames(text, display) : text)
  const clean = (text: string) => (render ? render(cleanLabel(text)) : cleanLabel(text))
  const current = effectiveFacts(memory.facts, participants).filter((f) => !f.pending)
  const facts = new Map(plainFacts(current, display, ambiguous).map((fact) => [fact.id, fact]))
  const labels = new Map<string, string>()
  const reserved = new Set<string>()
  const title = excludedTitle && normalize(excludedTitle)
  if (title) reserved.add(title)
  for (const [label, person] of participants) {
    reserved.add(normalize(label))
    if (typeof person === 'object' && person.name) reserved.add(normalize(person.name))
    if (typeof person === 'object' && person.id && person.enabled !== false) labels.set(person.id, label)
  }
  return records.map(({ participants: bound, unregistered, ...chunk }) => {
    // New chunks keep their owner through renames. Old ones require an exact, enabled label.
    const owners = new Map(bound?.map(({ label, id }) => [label, id]))
    const ids = new Set<string>()
    const resolve = (label: string) => {
      if (unregistered?.includes(label)) return reserved.has(normalize(label)) ? undefined : label
      const participant = participants.get(label)
      if (title && normalize(label) === title && !owners.has(label) && typeof participant === 'object' && participant.id)
        return
      const id = owners.get(label) ?? (typeof participant === 'object' && participant.id)
      if (!id) return participant ? label : undefined
      if (labels.has(id)) ids.add(id)
      return labels.get(id)
    }
    const characters = chunk.characters.flatMap((label) => resolve(label) ?? [])
    const relations = chunk.relations.flatMap((relation) => {
      const from = resolve(relation.from)
      const to = resolve(relation.to)
      if (!from || !to || ambiguous.has(normalize(from)) || ambiguous.has(normalize(to))) return []
      return [{ from, to, label: clean(relation.label), detail: clean(relation.detail) }]
    })
    const linked = chunk.factIds.flatMap((id) => facts.get(id) ?? [])
    const states = linked.flatMap((fact) => {
      const key = factKey(fact)
      const { subject, attribute } = fact
      if (subject && ambiguous.has(normalize(subject))) return []
      return key && subject && attribute ? [{ key, subject, attribute, current: currentFact(fact) }] : []
    })
    return {
      ...chunk,
      summary: clean(chunk.summary),
      keywords: ambiguous.size || render ? [...new Set(chunk.keywords.map(clean))] : chunk.keywords,
      characters: ambiguous.size ? [...new Set(characters.map(cleanLabel))] : characters,
      relations,
      ...(ids.size && { characterIds: [...ids] }),
      ...(states.length && { states }),
      facts: linked.filter(currentFact).map((fact) => (render ? render(fact.content) : fact.content)),
    }
  })
}
