import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { characterNameKey, type Turn } from '../../shared/types.ts'
import {
  excerptBounds,
  indexMessage,
  pageHits,
  searchLimit,
  type SearchPage,
} from '../../shared/chat/transcriptSearch.ts'

const querySchema = z.object({
  query: z.string().trim().min(1).max(searchLimit),
  cursor: z
    .object({
      roomId: z.uuid().optional(),
      room: z.int().positive(),
      position: z.int().nonnegative(),
      turn: z.int().nonnegative(),
      updated: z.int().nonnegative(),
    })
    .optional(),
  limit: z.int().positive().max(pageHits).default(pageHits),
})

function snippet(content: string, terms: string[]) {
  const text = content.normalize('NFKC').trim().replace(/\s+/gu, ' ')
  const { start, end } = excerptBounds(text, text.toLowerCase(), terms)
  return (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
}

// Each request is a bounded, read-only slice. No plaintext index or server-side
// search session outlives it. Keyset pagination avoids rescanning long transcripts.
export function transcriptSearch(db: DatabaseSync, input: unknown): SearchPage {
  const { query, cursor, limit } = querySchema.parse(input)
  // A cursor inside a room is valid only for that room and its saved revision.
  // Restarting at zero on a concurrent edit would return already displayed hits.
  if (
    cursor?.roomId &&
    !db
      .prepare('SELECT 1 FROM rooms WHERE rowid=? AND id=? AND updated=?')
      .get(cursor.room, cursor.roomId, cursor.updated)
  )
    return { hits: [], expired: true }
  const terms = [...new Set(characterNameKey(query).split(' '))]
  const hits: SearchPage['hits'] = []
  const until = performance.now() + 12
  let budget = 512
  const rooms = db.prepare(`SELECT r.rowid AS key,r.id,r.updated,r.count,
    json_extract(r.prefs,'$.userName') AS userName, json_type(r.prefs,'$.openingNames') AS frozen,
    json_extract(b.body,'$.title') AS title
    FROM rooms r JOIN bots b ON b.id=r.bot_id WHERE r.rowid<=? ORDER BY r.rowid DESC`)
  const rows = db.prepare(
    'SELECT id,position,role,content FROM turns WHERE room_id=? AND position>=? ORDER BY position',
  )
  for (const room of rooms.iterate(cursor?.room ?? Number.MAX_SAFE_INTEGER)) {
    const key = Number(room.key)
    const updated = Number(room.updated)
    const resume = cursor?.room === key && cursor.roomId === room.id
    let turn = resume ? cursor.turn : 0
    let position = resume ? cursor.position : 0
    for (const row of rows.iterate(room.id, position)) {
      const message = indexMessage(
        { role: row.role as Turn['role'], content: String(row.content) },
        String(room.userName ?? ''),
        String(room.title),
        !row.position && room.frozen ? [] : undefined,
      )
      if (message.role === 'user') turn++
      if (terms.every((term) => message.key.includes(term))) {
        const displayed = characterNameKey(message.displayed)
        const source = terms.every((term) => displayed.includes(term)) ? message.displayed : message.content
        hits.push({
          roomId: String(room.id),
          messageId: String(row.id),
          updated,
          position: Number(row.position),
          turn,
          role: message.role,
          excerpt: snippet(source, terms),
        })
      }
      position = Number(row.position) + 1
      if (hits.length >= limit || --budget <= 0 || performance.now() >= until) {
        if (position === room.count && !db.prepare('SELECT 1 FROM rooms WHERE rowid<? LIMIT 1').get(key))
          return { hits }
        return {
          hits,
          cursor: {
            room: key,
            roomId: String(room.id),
            position,
            turn,
            updated,
          },
        }
      }
    }
    if (key > 1 && (--budget <= 0 || performance.now() >= until))
      return {
        hits,
        cursor: { room: key - 1, position: 0, turn: 0, updated: 0 },
      }
  }
  return { hits }
}
