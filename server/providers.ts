import type { ModelOption } from '../shared.ts'
import { routerOptions, routerParameters, type RouterReasoning } from '../openRouterReasoning.ts'
import { vertexCatalog, vertexHeaders, VertexError } from './vertex.ts'
import { vertexTarget } from '../vertexTarget.ts'

export type Provider =
  'lmstudio' | 'strata' | 'openrouter' | 'vertex' | 'openai' | 'google' | 'anthropic' | 'custom'

export type ModelConfig = {
  connectionId?: string
  provider: Provider
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens: number
  disableReasoning?: boolean
  routerReasoning?: RouterReasoning
}

export type Turn = { role: 'user' | 'assistant'; content: string }

export const DEFAULT_URLS: Record<Provider, string> = {
  lmstudio: 'http://127.0.0.1:1234/v1',
  strata: 'http://127.0.0.1:8080/v1',
  vertex: '',
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  google: 'https://generativelanguage.googleapis.com/v1beta',
  anthropic: 'https://api.anthropic.com/v1',
  custom: '',
}

class ProviderError extends Error {}

function endpoint({ provider, baseUrl }: ModelConfig) {
  if (provider === 'vertex' && !vertexTarget(baseUrl))
    throw new ProviderError('Vertex AI 프로젝트 ID와 위치를 확인하세요.')
  if (!Object.hasOwn(DEFAULT_URLS, provider)) throw new ProviderError('지원하지 않는 제공자입니다.')
  const url = URL.parse(baseUrl.trim() || DEFAULT_URLS[provider])
  if (!url || url.username || url.password || /[?#]/.test(url.href)) {
    throw new ProviderError('인증 정보와 쿼리 문자열을 제외한 API 기본 주소를 입력하세요.')
  }
  const local = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) {
    throw new ProviderError('이 컴퓨터 외부의 API 서버에는 HTTPS 주소를 사용하세요.')
  }
  const target = url.href.replace(/\/+$/, '')
  if (provider === 'openrouter' && target !== DEFAULT_URLS.openrouter)
    throw new ProviderError('OpenRouter 전용 연결은 공식 API 주소만 사용합니다.')
  return target
}

function headersFor({ provider, apiKey }: ModelConfig) {
  const headers = new Headers()
  const key = apiKey.trim()
  if (!key && provider !== 'lmstudio' && provider !== 'strata' && provider !== 'custom') {
    throw new ProviderError('모델 설정에서 API 키를 입력하세요.')
  }
  if (provider === 'anthropic') headers.set('anthropic-version', '2026-10-21')
  if (provider === 'google') headers.set('x-goog-api-key', key)
  else if (key) headers.set('Authorization', `Bearer ${key}`)
  return headers
}

const statusHints: Record<number, string> = {
  400: '모델 이름, 입력 길이와 생성 설정을 확인하세요.',
  401: 'API 키를 확인하세요.',
  402: '계정 잔액과 API 사용 한도를 확인하세요.',
  403: 'API 키와 모델 접근 권한을 확인하세요.',
  404: 'API 기본 주소와 모델 이름을 확인하세요.',
  413: '메시지나 컨텍스트 길이를 줄여 보세요.',
  429: '사용량 한도나 요청 빈도를 확인하세요.',
}

// Parse only a bounded error payload. No upstream text, URLs, or headers go into the job journal.
type ServerError = { code?: number | string; message?: string; metadata?: { error_type?: string } }
async function readServerError(response: Response): Promise<ServerError | undefined> {
  const reader = response.body?.getReader()
  if (!reader) return
  try {
    const decoder = new TextDecoder()
    let text = ''
    let remaining = 8192
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      remaining -= value.byteLength
      if (remaining < 0) return
      text += decoder.decode(value, { stream: true })
    }
    return JSON.parse(text + decoder.decode())?.error
  } catch {
    // Unrecognized or incomplete errors use the same generic status hint as before.
  } finally {
    await reader.cancel().catch(() => {})
  }
}

function routerError(error?: ServerError, response?: Response) {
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

async function request<T>(
  config: ModelConfig,
  path: string,
  body: object | null,
  signal: AbortSignal | undefined,
  read: (response: Response, abort: AbortSignal) => Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(body ? 600_000 : 15_000)
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    abort.throwIfAborted()
    const base = endpoint(config)
    const headers =
      config.provider === 'vertex' ? await vertexHeaders(base, config.apiKey, abort) : headersFor(config)
    if (body) headers.set('Content-Type', 'application/json')
    const response = await fetch(base + path, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
      redirect: 'error',
      signal: abort,
    })
    if (!response.ok) {
      const localError = config.provider === 'lmstudio' && response.status === 400
      if (config.provider === 'openrouter') throw routerError(await readServerError(response), response)
      const message = localError ? (await readServerError(response))?.message : undefined
      const detail =
        typeof message === 'string' &&
        /model loading was stopped due to insufficient system resources/i.test(message)
          ? 'LM Studio가 메모리 부족으로 모델 로드를 중단했습니다. 사용하지 않는 모델을 내린 뒤 선택한 모델을 불러오세요.'
          : undefined
      if (!localError) await response.body?.cancel()
      const vertexHint =
        config.provider === 'vertex' && [401, 403].includes(response.status)
          ? 'Google 인증 만료 여부, Vertex AI API 활성화와 프로젝트 권한을 확인하세요.'
          : undefined
      const hint =
        detail ?? vertexHint ?? statusHints[response.status] ?? '서버 상태를 확인하고 다시 시도하세요.'
      throw new ProviderError(`모델 서버 오류 (${response.status}). ${hint}`)
    }
    const result = await read(response, abort)
    abort.throwIfAborted()
    return result
  } catch (error) {
    // Never return provider error payloads, raw fetch errors or headers to the client.
    if (signal?.aborted) throw new DOMException('요청이 취소되었습니다.', 'AbortError')
    if (timeout.aborted) throw new ProviderError('모델 서버 응답 시간이 초과되었습니다.')
    if (error instanceof ProviderError || error instanceof VertexError) throw error
    if (error instanceof SyntaxError) throw new ProviderError('모델 서버의 응답 형식을 확인하세요.')
    if (config.provider === 'lmstudio') {
      throw new ProviderError('LM Studio 또는 Bionic의 로컬 API 서버를 켜고 주소와 포트를 확인하세요.')
    }
    if (config.provider === 'strata')
      throw new ProviderError('Strata에서 모델을 시작하고 서버 주소와 포트를 확인하세요.')
    throw new ProviderError('모델 서버와 연결할 수 없습니다. API 주소와 네트워크를 확인하세요.')
  }
}

type ModelInfo = {
  id?: string
  name?: string
  supportedGenerationMethods?: string[]
  supported_parameters?: string[]
  reasoning?: Parameters<typeof routerOptions>[1]
  context_length?: number
  max_model_len?: number
  pricing?: { prompt?: string; completion?: string; request?: string }
  architecture?: { output_modalities?: string[]; input_modalities?: string[] }
}

export async function listModels(config: ModelConfig, signal?: AbortSignal): Promise<string[]> {
  return (await catalog(config, signal)).map((item) => item.id)
}

async function catalog(config: ModelConfig, signal?: AbortSignal): Promise<ModelOption[]> {
  if (config.provider === 'vertex') {
    const timeout = AbortSignal.timeout(20000)
    try {
      return await vertexCatalog(
        endpoint(config),
        config.apiKey,
        signal ? AbortSignal.any([signal, timeout]) : timeout,
      )
    } catch (error) {
      signal?.throwIfAborted()
      if (error instanceof VertexError || error instanceof ProviderError) throw error
      throw new ProviderError('Vertex AI 목록 조회에 실패했습니다. 네트워크, 인증과 프로젝트를 확인하세요.')
    }
  }
  const google = config.provider === 'google'
  const query = google ? '?pageSize=1000' : config.provider === 'anthropic' ? '?limit=1000' : ''
  const path = config.provider === 'openrouter' ? '/models/user' : '/models' + query
  return request(config, path, null, signal, async (response) => {
    const data = (await response.json()) as { models?: ModelInfo[]; data?: ModelInfo[] } | null
    const items = google ? data?.models : data?.data
    if (!Array.isArray(items))
      throw new ProviderError('모델 목록을 읽을 수 없습니다. API 기본 주소를 확인하세요.')
    const models = new Map<string, ModelOption>()
    for (const item of items) {
      if (
        google &&
        item?.supportedGenerationMethods &&
        !item.supportedGenerationMethods.includes('generateContent')
      )
        continue
      const raw = google ? item?.name : item?.id
      if (typeof raw !== 'string' || !raw.trim()) continue
      const id = google ? raw.replace(/^models\//, '') : raw
      const option: ModelOption = { id }
      if (config.provider === 'strata') {
        option.loaded = true
        const size = item.context_length ?? item.max_model_len
        if (Number.isSafeInteger(size)) option.contextSize = size
      }
      if (config.provider === 'openrouter') {
        const arch = item.architecture
        if (
          [arch?.input_modalities, arch?.output_modalities].some(
            (m) => Array.isArray(m) && !m.includes('text'),
          )
        )
          continue
        if (typeof item.name === 'string' && item.name.trim()) option.name = item.name
        if (item.reasoning) option.routerOptions = routerOptions(id, item.reasoning)
        const p = item.pricing
        if (p && [p.prompt, p.completion, p.request].some((value) => Number(value) > 0)) option.price = 'paid'
        else if (
          p &&
          id.endsWith(':free') &&
          [p.prompt, p.completion, p.request ?? '0'].every(
            (value) => typeof value === 'string' && /^0(?:\.0+)?$/.test(value),
          )
        )
          option.price = 'free'
        if (Array.isArray(item.supported_parameters))
          option.structured = item.supported_parameters.includes('structured_outputs')
        if (Number.isSafeInteger(item.context_length)) option.contextSize = item.context_length
      }
      models.set(id, option)
    }
    return [...models.values()]
  })
}

type LocalModel = {
  type?: string
  key?: string
  loaded_instances?: { id?: string; config?: { context_length?: number } }[]
}

export async function inspectModels(config: ModelConfig, signal?: AbortSignal): Promise<ModelOption[]> {
  if (config.provider === 'lmstudio') {
    // Only the native catalog distinguishes installed models from active instances.
    const native = { ...config, baseUrl: endpoint(config).replace(/\/v1$/, '') + '/api/v1' }
    try {
      return await request(native, '/models', null, signal, async (response) => {
        const { models } = (await response.json()) as { models: LocalModel[] }
        if (!Array.isArray(models)) throw new Error()
        const options: ModelOption[] = []
        for (const item of models) {
          if (item?.type !== 'llm' || !item.key) continue
          if (!Array.isArray(item.loaded_instances)) throw new Error()
          if (!item.loaded_instances.length) options.push({ id: item.key, loaded: false })
          for (const instance of item.loaded_instances) {
            const size = instance?.config?.context_length
            options.push({
              id: instance?.id || item.key,
              loaded: true,
              ...(Number.isSafeInteger(size) ? { contextSize: size } : {}),
            })
          }
        }
        return options
      })
    } catch {
      signal?.throwIfAborted()
      // Compatible servers can expose /v1/models without load information.
    }
  }
  return catalog(config, signal)
}

function generationRequest(config: ModelConfig, system: string, turns: Turn[], schema?: object) {
  const { provider, temperature, maxTokens } = config
  const model = config.model.trim()
  if (!model) throw new ProviderError('모델 설정에서 사용할 모델을 선택하세요.')
  // Keep database IDs, timestamps and other local metadata off the wire.
  const messages = turns.map(({ role, content }) => ({ role, content }))
  if (provider === 'google' || provider === 'vertex') {
    const raw =
      provider === 'vertex'
        ? model.replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '')
        : model.replace(/^models\//, '')
    if (provider === 'vertex' && !/^[\w-][\w.@-]*$/.test(raw))
      throw new ProviderError('Vertex AI의 Gemini 모델 ID를 확인하세요.')
    const name = encodeURIComponent(raw)
    return {
      path: `/models/${name}:streamGenerateContent?alt=sse`,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        contents: messages.map(({ role, content }) => ({
          role: role === 'assistant' ? 'model' : 'user',
          parts: [{ text: content }],
        })),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          ...(schema ? { responseMimeType: 'application/json', responseJsonSchema: schema } : {}),
        },
      },
    }
  }
  if (provider === 'anthropic') {
    return {
      path: '/messages',
      body: {
        model,
        system,
        messages,
        stream: true,
        max_tokens: maxTokens,
        ...(schema ? { output_config: { format: { type: 'json_schema', schema } } } : {}),
      },
    }
  }
  const openai = provider === 'openai'
  const reasoning = openai && /^(?:o\d|gpt-(?:[5-9]|sol))/i.test(model)
  return {
    path: '/chat/completions',
    body: {
      model,
      messages: [{ role: reasoning ? 'developer' : 'system', content: system }, ...messages],
      stream: true,
      ...(provider === 'lmstudio' && config.disableReasoning ? { reasoning_effort: 'none' } : {}),
      ...(provider === 'openrouter' ? routerParameters(model, config.routerReasoning) : {}),
      ...(schema && provider === 'openrouter' ? { provider: { require_parameters: true } } : {}),
      ...(schema && provider !== 'custom'
        ? {
            response_format: {
              type: 'json_schema',
              json_schema: { name: 'record_memory', strict: true, schema },
            },
          }
        : {}),
      ...(reasoning ? {} : { temperature }),
      ...(openai ? { max_completion_tokens: maxTokens } : { max_tokens: maxTokens }),
    },
  }
}

// SSE records can span network packets, including a split UTF-8 character or CRLF pair.
async function* events(response: Response) {
  if (!response.body) throw new ProviderError('모델 서버가 빈 응답을 보냈습니다.')
  const decoder = new TextDecoder()
  let pending = ''
  let data: string[] = []
  const reader = response.body.getReader()
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      pending += decoder.decode(value, { stream: true })
      const lines = pending.split('\n')
      pending = lines.pop()!
      for (const line of lines) {
        if (!line || line === '\r') {
          if (data.length) yield data.join('\n').trim()
          data = []
        } else if (line.startsWith('data:')) data.push(line.slice(5).trim())
      }
    }
  } finally {
    await reader.cancel()
  }
  pending += decoder.decode()
  if (pending.startsWith('data:')) data.push(pending.slice(5).trim())
  if (data.length) yield data.join('\n').trim()
}

type TextPart = { type?: string; text?: string; thought?: boolean }
type Completion = {
  content?: string | null
  reasoning?: string
  reasoning_content?: string
  reasoning_details?: unknown[]
  refusal?: string
}
type Packet = {
  error?: ServerError
  type?: string
  delta?: TextPart
  content?: TextPart[]
  candidates?: { content?: { parts?: TextPart[] }; finishReason?: string }[]
  promptFeedback?: { blockReason?: string }
  choices?: { delta?: Completion; message?: Completion; finish_reason?: string; error?: ServerError }[]
  usage?: { completion_tokens?: number; completion_tokens_details?: { reasoning_tokens?: number } }
}

// The last SSE usage frame may follow a finish_reason, with no visible text.
// Keep only counts and a boolean, never the model's private reasoning.
class RouterReply {
  reasoning = false
  reasoningTokens?: number
  outputTokens?: number

  inspect(packet: Packet) {
    const choice = packet.choices?.[0]
    if (packet.error || choice?.error || packet.type === 'error' || choice?.finish_reason === 'error')
      throw routerError(packet.error ?? choice?.error)
    const part = choice?.delta ?? choice?.message
    if (choice?.finish_reason === 'content_filter' || part?.refusal)
      throw new ProviderError('OpenRouter 모델 제공업체의 콘텐츠 필터로 답변이 제한되었습니다.')
    this.reasoning ||= !!(part?.reasoning || part?.reasoning_content || part?.reasoning_details?.length)
    const usage = packet.usage
    const reasoning = usage?.completion_tokens_details?.reasoning_tokens
    const output = usage?.completion_tokens
    if (typeof reasoning === 'number' && Number.isSafeInteger(reasoning) && reasoning > 0)
      this.reasoningTokens = reasoning
    if (typeof output === 'number' && Number.isSafeInteger(output) && output > 0) this.outputTokens = output
  }

  empty(maxTokens: number, reachedLimit: boolean, memory: boolean) {
    const format = (n: number) => n.toLocaleString('ko-KR')
    const destination = memory
      ? '모델 배정에서 기억에 쓰는 모델의 최대 출력을'
      : '채팅방 설정 → 출력에서 출력 길이를'
    const limit = reachedLimit || (this.outputTokens ?? 0) >= maxTokens
    const start = limit
      ? `OpenRouter가 답변을 쓰기 전에 출력 한도(${format(maxTokens)}토큰)에 도달했습니다.`
      : 'OpenRouter가 답변 본문을 보내지 않았습니다.'
    if (this.reasoningTokens || this.reasoning) {
      const usage =
        this.outputTokens && this.reasoningTokens
          ? `출력 ${format(this.outputTokens)}토큰 중 ${format(this.reasoningTokens)}토큰을 추론에 썼습니다.`
          : '추론만 수신했습니다.'
      return new ProviderError(
        `${start} ${usage} ${destination} 늘려 보세요. 지원 모델은 추론 강도도 낮출 수 있습니다.`,
      )
    }
    if (limit) return new ProviderError(`${start} ${destination} 늘려 보세요.`)
    return new ProviderError(`${start} OpenRouter 로그에서 종료 사유와 요청 제한 여부를 확인하세요.`)
  }
}

function extract(provider: Provider, packet: Packet) {
  if (!packet || packet.error || packet.type === 'error')
    throw new ProviderError('모델의 응답 생성 중 오류가 발생했습니다.')
  if (provider === 'google' || provider === 'vertex') {
    const candidate = packet.candidates?.[0]
    if (packet.promptFeedback?.blockReason || candidate?.finishReason === 'SAFETY') {
      throw new ProviderError('Google에서 이 요청에 대한 응답을 제한했습니다.')
    }
    return {
      text: candidate?.content?.parts
        ?.filter((p) => !p.thought)
        .map((p) => p.text)
        .join(''),
      done: !!candidate?.finishReason,
    }
  }
  if (provider === 'anthropic') {
    const text =
      packet.delta?.type === 'text_delta'
        ? packet.delta.text
        : packet.content
            ?.filter((p) => p.type === 'text')
            .map((p) => p.text)
            .join('')
    return { text, done: packet.type === 'message_stop' }
  }
  const choice = packet.choices?.[0]
  return { text: choice?.delta?.content ?? choice?.message?.content, done: !!choice?.finish_reason }
}

export async function generate(
  config: ModelConfig,
  system: string,
  messages: Turn[],
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  schema?: object,
): Promise<string> {
  const { path, body } = generationRequest(config, system, messages, schema)
  return request(config, path, body, signal, async (response, abort) => {
    let result = ''
    let complete = false
    let reachedLimit = false
    const router = config.provider === 'openrouter' ? new RouterReply() : undefined
    function consume(packet: Packet) {
      abort.throwIfAborted()
      if (packet) router?.inspect(packet)
      const { text, done } = extract(config.provider, packet)
      reachedLimit ||= packet.choices?.[0]?.finish_reason === 'length'
      complete ||= done
      if (typeof text === 'string' && text.length) {
        result += text
        onDelta(text)
      }
    }
    if (response.headers.get('Content-Type')?.includes('application/json')) {
      // Some compatible servers ignore stream=true and return a single completion.
      consume((await response.json()) as Packet)
      complete = true
    } else {
      for await (const data of events(response)) {
        if (data === '[DONE]') {
          complete = true
          break
        }
        if (data) consume(JSON.parse(data))
      }
    }
    if (!complete) throw new ProviderError('응답이 끝나기 전에 연결이 끊어졌습니다. 다시 시도하세요.')
    if (!result.trim() && router) throw router.empty(config.maxTokens, reachedLimit, !!schema)
    if (!result.trim() && reachedLimit && config.provider === 'lmstudio') {
      throw new ProviderError(
        '답변을 쓰기 전에 출력 한도에 도달했습니다. 최대 출력 토큰을 늘리거나 지원 모델에서 전체 설정의 추론 끄기를 켜세요.',
      )
    }
    if (!result.trim())
      throw new ProviderError('모델이 텍스트를 반환하지 않았습니다. 모델과 최대 출력 토큰을 확인하세요.')
    return result
  })
}
