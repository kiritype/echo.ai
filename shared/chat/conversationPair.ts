import type { Room } from '../types.ts'

type Transcript = Pick<Room, 'messages' | 'messageIds'>

export function pairAt(room: Transcript, index: number) {
  const { messages, messageIds } = room
  const pos = messages[index]?.role === 'user' ? index : index - 1
  if (messages[pos]?.role !== 'user' || messages[pos + 1]?.role !== 'assistant') return
  const inputId = messageIds?.[pos]
  const answerId = messageIds?.[pos + 1]
  if (inputId && answerId) return { pos, inputId, answerId }
}

// Never fall back to an earlier turn when the transcript ends in an unpaired message.
export function lastPair(room: Transcript, index = room.messages.length - 1) {
  const end = room.messages.length - 1
  if (end < 1 || (index !== end && index !== end - 1)) return
  const pair = pairAt(room, end)
  if (pair?.pos === end - 1) return pair
}
