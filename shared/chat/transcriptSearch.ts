import { characterNameKey, type Turn } from '../types.ts'
import { renderNames, type NameRange } from './names.ts'

export const searchLimit = 160
export const pageHits = 20
export type SearchCursor = {
  room: number
  roomId?: string
  position: number
  turn: number
  updated: number
}
export type SearchHit = {
  roomId: string
  messageId: string
  position: number
  updated: number
  turn: number
  role: Turn['role']
  excerpt: string
}
export type SearchPage = {
  hits: SearchHit[]
  cursor?: SearchCursor
  expired?: true
}

// A frozen greeting already contains the names that were visible when the room was created.
export function indexMessage(
  { role, content }: Turn,
  userName?: string,
  title?: string,
  opening?: NameRange[],
) {
  const displayed = opening || userName === undefined ? content : renderNames(content, { userName, title })
  const raw = characterNameKey(content)
  const key = displayed === content ? raw : characterNameKey(displayed) + '\n' + raw
  return { role, content, displayed, key }
}

export function excerptBounds(text: string, key: string, terms: string[]) {
  let hit = Infinity
  let length = 0
  for (const term of terms) {
    const i = key.indexOf(term)
    if (i >= 0 && (i < hit || (i === hit && term.length > length))) {
      hit = i
      length = term.length
    }
  }
  const start = isFinite(hit) ? Math.max(0, hit - 32) : 0
  return {
    start,
    end: Math.min(text.length, start + Math.max(104, length + 48)),
  }
}
