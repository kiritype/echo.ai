import type { Room } from '../../../shared/types.ts'

// Preview and generation share the same target. A blank instruction still
// means regenerate, while undefined is an ordinary new message.
export function answerRequest(room: Room, content: string, guidance?: string, onceIds?: string[]) {
  const retry = guidance !== undefined
  return {
    content: retry ? '' : content,
    retry,
    retryMessageId: retry ? room.messageIds?.at(-1) : undefined,
    retryGuidance: guidance?.trim() || undefined,
    ...(onceIds?.length ? { onceIds } : {}),
    baseUpdated: room.updated,
  }
}

// All local requests use the launcher's HttpOnly session cookie, including
// uploads and streaming responses that do not pass through request().
export async function localFetch(url: string, options?: RequestInit) {
  const response = await fetch(url, options)
  if (response.status === 401 || response.status === 423)
    window.dispatchEvent(new Event('echo-session-check'))
  return response
}

export class PinShortfallError extends Error {}
export class ConflictError extends Error {}
export class RequestRejectedError extends Error {}

export class HistoryShortfallError extends Error {
  historyShortfall: number
  constructor(message: string, tokens: number) {
    super(message)
    this.historyShortfall = tokens
  }
}

export async function request<T>(path: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  const response = await localFetch(
    '/api/' + path,
    body === undefined
      ? { signal }
      : {
          signal,
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        },
  )
  if (!response.headers.get('content-type')?.includes('application/json'))
    throw Error('로컬 서버의 응답을 확인해 주세요.')
  const data = await response.json()
  if (response.status === 409 && Number.isSafeInteger(data.pinShortfall) && data.pinShortfall > 0)
    throw new PinShortfallError(data.error || '고정한 원문을 모두 담을 수 없습니다.')
  if (response.status === 409 && Number.isSafeInteger(data.historyShortfall) && data.historyShortfall > 0)
    throw new HistoryShortfallError(data.error || '직전 대화를 포함할 수 없습니다.', data.historyShortfall)
  if (response.status === 409) throw new ConflictError(data.error || '다른 창에서 내용이 변경되었습니다.')
  if (response.status === 400) throw new RequestRejectedError(data.error || '처리할 수 없습니다.')
  if (!response.ok) throw Error(data.error || '처리할 수 없습니다.')
  return data
}
export function errorText(e: unknown) {
  return e instanceof Error ? e.message : '다시 시도해 주세요.'
}
