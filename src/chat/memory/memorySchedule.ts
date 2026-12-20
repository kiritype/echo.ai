import type { Room } from '../../../shared/types.ts'

export function intervalLabel(interval: number) {
  if (!Number.isInteger(interval) || interval < 0 || interval > 100) return '주기 확인 필요'
  return interval === 0 ? '수동' : interval === 1 ? '매 턴' : interval + '턴마다'
}

// The server checks the number of user inputs since the last processed message.
// A greeting or an assistant reply left over from a partial summary is not a turn.
export function pendingTurns(room: Room, processed = room.processed) {
  let count = 0
  for (let i = processed; i < room.messages.length; i++) if (room.messages[i].role === 'user') count++
  return count
}

export function memoryGap(pending: number, history: number, interval: number) {
  if (pending > history)
    return `미반영 대화 중 앞의 ${pending - history}턴은 최근 원문 범위 밖에 있습니다. ‘기억 관리’에서 지금 요약할 수 있습니다.`
  // Auto updates run after saving the answer. An interval of N can therefore
  // require up to N - 1 previous pairs before the next extraction.
  if (interval > history + 1)
    return `갱신 직전에는 미반영 대화가 ${interval - 1}턴까지 쌓입니다. 원문을 더 불러오거나 갱신 주기를 줄이면 대화가 끊길 가능성이 줄어듭니다.`
}
