export class ProviderError extends Error {}

export const statusHints: Record<number, string> = {
  400: '모델 이름, 입력 길이와 생성 설정을 확인하세요.',
  401: 'API 키를 확인하세요.',
  402: '계정 잔액과 API 사용 한도를 확인하세요.',
  403: 'API 키와 모델 접근 권한을 확인하세요.',
  404: 'API 기본 주소와 모델 이름을 확인하세요.',
  413: '메시지나 컨텍스트 길이를 줄여 보세요.',
  429: '사용량 한도나 요청 빈도를 확인하세요.',
}

export type ServerError = {
  code?: number | string
  message?: string
  metadata?: { error_type?: string }
  details?: { reason?: string }[]
}

export function studioError(status: number, error?: ServerError) {
  const keyIssue =
    status === 401 ||
    (Array.isArray(error?.details) &&
      error.details.some((d) => typeof d?.reason === 'string' && d.reason.startsWith('API_KEY_'))) ||
    (typeof error?.message === 'string' && /api key (?:not valid|expired|is invalid)/i.test(error.message))
  const hints: Record<number, string> = {
    403: 'Gemini API 사용 권한과 Google AI Studio의 키 제한을 확인하세요.',
    404: '모델 목록을 다시 조회하고 사용 가능한 Gemini 모델을 선택하세요.',
    429: '이 프로젝트의 Gemini API 사용 한도와 요청 빈도를 확인하세요.',
  }
  const hint = keyIssue
    ? 'Google AI Studio에서 Gemini API 키의 유효성과 사용 제한을 확인하세요.'
    : (hints[status] ?? statusHints[status] ?? '잠시 후 다시 시도하세요.')
  return new ProviderError(`Google AI Studio 오류 (${status}). ${hint}`)
}

export function routerError(error?: ServerError, response?: Response) {
  const status = Number(error?.code)
  const code =
    response?.status ?? (Number.isInteger(status) && status >= 400 && status < 600 ? status : undefined)
  const type = error?.metadata?.error_type
  const title = 'OpenRouter 오류' + (code ? ` (${code})` : '') + '. '
  if (code === 429 || type === 'rate_limit_exceeded') {
    const delay = response?.headers.get('retry-after')
    const wait = delay && /^\d{1,6}$/.test(delay) && Number(delay) > 0 ? Number(delay) + '초' : '잠시'
    return new ProviderError(
      title +
        `요청이 제한되었습니다. ${wait} 후 다시 시도하세요. 계속되면 무료 모델 한도와 제공업체 혼잡 여부를 확인하세요.`,
    )
  }
  const message = typeof error?.message === 'string' ? error.message : ''
  if (code === 404 && /data policy|privacy settings|data collection/i.test(message))
    return new ProviderError(title + '현재 데이터 정책에 맞는 제공업체가 없습니다. 다른 모델을 선택하세요.')
  if (code === 404 && /required parameters|support.*parameters|structured outputs/i.test(message))
    return new ProviderError(
      title + '요청한 출력 형식을 지원하는 제공업체가 없습니다. 모델 배정을 확인하세요.',
    )
  if (type === 'context_length_exceeded')
    return new ProviderError(
      title + '모델의 컨텍스트 크기를 초과했습니다. 입력 한도와 출력 길이를 확인하세요.',
    )
  return new ProviderError(
    title +
      ((code && statusHints[code]) ||
        '모델 제공업체에서 요청을 완료하지 못했습니다. 잠시 후 다시 시도하세요.'),
  )
}

export function flexUnavailable(status: number) {
  return new ProviderError(
    `Flex 요청을 처리할 수 없습니다 (${status}). 일반으로 자동 재시도하지 않았습니다. 잠시 후 다시 시도하세요.`,
  )
}

export function generationError() {
  return new ProviderError('모델의 응답 생성 중 오류가 발생했습니다.')
}
