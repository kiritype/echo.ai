import type { Room, Turn } from '../types.ts'

export const pageTurns = 20
export const pageMessages = pageTurns * 2

// Absolute message positions, including the optional opening. End is exclusive.
export type MessageRange = { start: number; end: number }
export type TranscriptPage = Pick<
  Room,
  | 'id'
  | 'updated'
  | 'messages'
  | 'messageIds'
  | 'turnAssets'
  | 'searchAttributions'
  | 'continuations'
  | 'answerVersions'
  | 'variableResults'
  | 'variableInputs'
> & { start: number }
export type RecentRoom = Room & { earlierRoles?: string; previousScene?: { index: number; content: string } }

export function before(end: number, opening: boolean): MessageRange {
  const start = end - pageMessages
  return { start: start <= Number(opening) ? 0 : start, end }
}

export function after(start: number, count: number, opening: boolean): MessageRange {
  return { start, end: Math.min(count, start + pageMessages + Number(start === 0 && opening)) }
}

export function latest(count: number, opening: boolean, pending: boolean): MessageRange {
  const { start } = before(Math.max(0, count - Number(pending)), opening)
  return { start, end: count }
}

// Client-side positional index only. An empty ID marks an unavailable message.
// Never send the index back to the model or use it for searching or exporting.
export type ReadingRoom = Room & { partial?: true }
export function indexRecent({ earlierRoles, previousScene, ...room }: RecentRoom): ReadingRoom {
  if (!earlierRoles) return room
  const previous = Array.from(earlierRoles, (role, index): Turn => ({
    role: role === 'a' ? 'assistant' : 'user',
    content: previousScene?.index === index ? previousScene.content : '',
  }))
  return {
    ...room,
    partial: true,
    messages: [...previous, ...room.messages],
    messageIds: [...Array<string>(previous.length).fill(''), ...(room.messageIds ?? [])],
  }
}

export function withPage(room: ReadingRoom, page: TranscriptPage): ReadingRoom {
  if (page.id !== room.id || page.updated !== room.updated)
    throw Error('대화가 변경되었습니다. 채팅방을 다시 열어 주세요.')
  if (!room.partial) return room
  const { start, messages, messageIds } = page
  if (!messageIds || messages.length !== messageIds.length || start + messages.length > room.count)
    throw Error('대화 내용을 확인할 수 없습니다.')
  const next = { ...room, messages: room.messages.slice(), messageIds: room.messageIds!.slice() }
  next.messages.splice(start, messages.length, ...messages)
  next.messageIds.splice(start, messages.length, ...messageIds)
  if (page.turnAssets) next.turnAssets = { ...room.turnAssets, ...page.turnAssets }
  if (page.answerVersions) next.answerVersions = { ...room.answerVersions, ...page.answerVersions }
  if (page.variableResults) next.variableResults = { ...room.variableResults, ...page.variableResults }
  if (page.variableInputs) next.variableInputs = { ...room.variableInputs, ...page.variableInputs }
  if (page.continuations) next.continuations = { ...room.continuations, ...page.continuations }
  if (page.searchAttributions)
    next.searchAttributions = { ...room.searchAttributions, ...page.searchAttributions }
  return next
}
