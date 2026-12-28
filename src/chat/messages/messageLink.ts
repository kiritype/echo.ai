import {
  after,
  latest,
  pageMessages,
  withPage,
  type ReadingRoom,
  type TranscriptPage,
} from '../../../shared/chat/transcriptPage.ts'
import type { SearchHit } from '../../../shared/chat/transcriptSearch.ts'
import { request } from '../../shared/api/api.ts'
import { t } from '../../i18n/index.ts'

export const isRoom = (path: string) =>
  /^chat\/[\w-]+(?:\/(?:memory-output|message\/\d{1,10}\/[\w-]+\/\d{1,16}))?$/.test(path)

export function messageRoute({ roomId, position, messageId, updated }: SearchHit) {
  return `chat/${roomId}/message/${position}/${messageId}/${updated}`
}

export function messageRange(room: ReadingRoom, position: number) {
  const opening = room.messages[0]?.role === 'assistant'
  const recent = latest(room.count, opening, room.messages.at(-1)?.role === 'user')
  if (position >= recent.start) return recent
  const pair = room.messages[position]?.role === 'assistant' ? position - 1 : position
  const around = Math.max(0, pair - pageMessages / 2)
  return after(around <= Number(opening) ? 0 : Math.min(around, recent.start), room.count, opening)
}

// Validate against the fresh room and the page's durable message ID before
// rendering. Retrying/editing a message can keep its ID but changes the revision.
export async function readTarget(room: ReadingRoom, path: string, signal: AbortSignal) {
  const [, id, kind, index, messageId, revision] = path.split('/')
  if (!kind || kind === 'memory-output') return room
  const position = Number(index)
  if (!isRoom(path) || id !== room.id || room.updated !== Number(revision) || position >= room.count)
    throw Error(t('nav.stale'))
  const { start, end } = messageRange(room, position)
  if (room.partial && !room.messageIds?.[start]) {
    const url = `rooms/${id}?view=page&updated=${room.updated}&start=${start}&end=${end}`
    room = withPage(room, await request<TranscriptPage>(url, undefined, signal))
  }
  if (room.messageIds?.[position] !== messageId) throw Error(t('nav.stale'))
  return room
}
