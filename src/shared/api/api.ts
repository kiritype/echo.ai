import { defaultMessage } from '../../../shared/i18n.ts'
import { localizeMessage } from '../../i18n/index.ts'
import type { Room } from '../../../shared/types.ts'

export type AnswerTarget = {
  inputId: string
  answerId: string
  expectedVersionId: string
  versionId: string
}

// Preview and generation share the same target. A blank instruction still
// means regenerate, while undefined is an ordinary new message.
export function answerRequest(
  room: Room,
  content: string,
  guidance?: string,
  onceIds?: string[],
  continuation = false,
  answerSelection?: AnswerTarget,
) {
  const retry = guidance !== undefined
  const target = retry && room.messageIds?.at(-1)
  return {
    content: retry ? '' : content,
    ...(!retry && continuation && { continuation: true }),
    ...(!retry && answerSelection && { answerSelection }),
    retry,
    retryMessageId: retry ? room.messageIds?.at(-1) : undefined,
    ...(target && room.answerVersions?.[target] && { retryVersionId: room.answerVersions[target].id }),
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

class ApiError extends Error {
  original: string
  constructor(source: string) {
    super(localizeMessage(source))
    this.original = source
  }
}
export class PinShortfallError extends ApiError {}
export class ConflictError extends ApiError {}
export class RequestRejectedError extends ApiError {}

export class HistoryShortfallError extends ApiError {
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
    throw new ApiError(defaultMessage('common.invalidServerResponse'))
  const data = await response.json()
  if (response.ok) return data
  const message = typeof data?.error === 'string' ? data.error : ''
  if (data?.validation && typeof data.validation.field === 'string') {
    const detail = data.validation.detail || defaultMessage('error.response.invalidInput')
    throw new RequestRejectedError([data.validation.field, detail].filter(Boolean).join(' '))
  }
  if (response.status === 409 && Number.isSafeInteger(data.pinShortfall) && data.pinShortfall > 0)
    throw new PinShortfallError(message || defaultMessage('chat.pinsExceedLimit'))
  if (response.status === 409 && Number.isSafeInteger(data.historyShortfall) && data.historyShortfall > 0)
    throw new HistoryShortfallError(
      message || defaultMessage('chat.previousExchangeUnavailable'),
      data.historyShortfall,
    )
  if (response.status === 409) throw new ConflictError(message || defaultMessage('common.concurrentChange'))
  if (response.status === 400)
    throw new RequestRejectedError(message || defaultMessage('common.requestFailed'))
  throw new ApiError(message || defaultMessage('common.requestFailed'))
}
export function errorSource(e: unknown) {
  return e instanceof ApiError
    ? e.original
    : e instanceof Error
      ? e.message
      : defaultMessage('common.tryAgainHint')
}
export function errorText(e: unknown) {
  return localizeMessage(errorSource(e))
}
