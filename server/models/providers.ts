import https from 'node:https'
import { Readable } from 'node:stream'
import type { ModelConfig, Provider, Turn } from '../../shared/models/config.ts'
import type { ModelInfo, ModelOption } from '../../shared/types.ts'
import { routerInfo, validCap, type RouterListing } from '../../shared/models/catalogSource.ts'
import type { TokenUsage } from '../../shared/chat/tokenReceipt.ts'
import { memoryFinishReasons, outputLimitReached, type MemoryFinish } from '../../shared/chat/memoryOutput.ts'
import { googleStudioUrl, needsStudioReset } from '../../shared/models/modelRoutes.ts'
import { supportsEffort } from '../../shared/models/reasoning.ts'
import { routerSearchEngines, supportsSearchChat } from '../../shared/models/searchChat.ts'
import type { GroundingMetadata, SearchChat } from './searchChat.ts'
import { roomCacheMode, type PromptCache } from '../../shared/models/promptCache.ts'
import {
  flexTarget,
  type RequestedTier,
  type ServiceTier,
  type FlexInfo,
} from '../../shared/models/serviceTier.ts'
import { routerOptions, routerParameters } from '../../shared/models/openRouterReasoning.ts'
import { vertexCatalog, vertexHeaders, VertexError } from './vertex.ts'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'

export const DEFAULT_URLS: Record<Provider, string> = {
  lmstudio: 'http://127.0.0.1:1234/v1',
  strata: 'http://127.0.0.1:8080/v1',
  vertex: '',
  openrouter: 'https://openrouter.ai/api/v1',
  openai: 'https://api.openai.com/v1',
  google: googleStudioUrl,
  anthropic: 'https://api.anthropic.com/v1',
  custom: '',
}

class ProviderError extends Error {}

function endpoint({ provider, baseUrl }: ModelConfig) {
  if (provider === 'google') {
    if (needsStudioReset({ provider, baseUrl }))
      throw new ProviderError(
        'Google AI Studio는 Gemini API 공식 주소만 사용합니다. 연결 관리에서 주소를 변경하세요.',
      )
    return googleStudioUrl
  }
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
  if (provider === 'google' && !key)
    throw new ProviderError('Google AI Studio에서 발급한 Gemini API 키를 입력하세요.')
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
type ServerError = {
  code?: number | string
  message?: string
  metadata?: { error_type?: string }
  details?: { reason?: string }[]
}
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

function studioError(status: number, error?: ServerError) {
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

// Flex can wait more than five minutes before sending even headers.
// Node fetch has its own shorter idle limits, independent of AbortSignal.
// Only validated HTTPS endpoints can reach this single POST.
const flexTimeoutSeconds = 20 * 60

function flexPost(url: string, headers: Headers, body: string, signal: AbortSignal) {
  return new Promise<Response>((resolve, reject) => {
    const options = { method: 'POST', headers: Object.fromEntries(headers), signal, agent: false }
    const req = https.request(url, options, (res) => {
      try {
        const status = res.statusCode ?? 502
        const responseHeaders = new Headers()
        for (let i = 0; i < res.rawHeaders.length; i += 2)
          responseHeaders.append(res.rawHeaders[i], res.rawHeaders[i + 1])
        const empty = status === 204 || status === 205 || status === 304
        if (empty) res.resume()
        const stream = empty ? null : (Readable.toWeb(res) as ReadableStream<Uint8Array>)
        resolve(new Response(stream, { status, headers: responseHeaders }))
      } catch (error) {
        res.destroy()
        reject(error)
      }
    })
    req.once('error', reject)
    req.end(body)
  })
}

function reportedTier(value: unknown): ServiceTier | undefined {
  if (typeof value !== 'string' || !value.trim()) return
  const name = value
    .trim()
    .toLowerCase()
    .replace(/^service_tier_/, '')
  if (name === 'standard' || name === 'default') return 'standard'
  if (name === 'flex' || name === 'priority') return name
  if (name !== 'unspecified') return 'other'
}

function flexUnavailable(status: number) {
  return new ProviderError(
    `Flex 요청을 처리할 수 없습니다 (${status}). 일반으로 자동 재시도하지 않았습니다. 잠시 후 다시 시도하세요.`,
  )
}

async function request<T>(
  config: ModelConfig,
  path: string,
  body: object | null,
  signal: AbortSignal | undefined,
  read: (response: Response, abort: AbortSignal) => Promise<T>,
): Promise<T> {
  const flex = body && 'service_tier' in body && body.service_tier === 'flex'
  const timeout = AbortSignal.timeout(flex ? flexTimeoutSeconds * 1000 : body ? 600_000 : 15_000)
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    abort.throwIfAborted()
    const base = endpoint(config)
    const headers =
      config.provider === 'vertex' ? await vertexHeaders(base, config.apiKey, abort) : headersFor(config)
    if (body) headers.set('Content-Type', 'application/json')
    if (flex && config.provider === 'google') headers.set('X-Server-Timeout', String(flexTimeoutSeconds))
    const response = flex
      ? await flexPost(base + path, headers, JSON.stringify(body), abort)
      : await fetch(base + path, {
          method: body ? 'POST' : 'GET',
          headers,
          body: body ? JSON.stringify(body) : undefined,
          redirect: 'error',
          signal: abort,
        })
    if (!response.ok) {
      if (flex && (response.status === 429 || response.status === 503)) {
        await response.body?.cancel().catch(() => {})
        throw flexUnavailable(response.status)
      }
      const localError = config.provider === 'lmstudio' && response.status === 400
      if (config.provider === 'google') {
        const error = studioError(response.status, await readServerError(response))
        if (response.status === 400 && body && 'tools' in body)
          throw new ProviderError(
            error.message +
              (flex
                ? ' 서치챗과 Flex를 함께 사용할 수 있는지도 확인하세요. 일반으로 자동 재시도하지 않았습니다.'
                : ' 현재 모델의 Google 검색 지원 여부도 확인하세요.'),
          )
        throw error
      }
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
    if (timeout.aborted)
      throw new ProviderError(
        flex
          ? 'Flex 응답 대기 시간(20분)을 초과했습니다. 일반으로 자동 재시도하지 않았습니다.'
          : '모델 서버 응답 시간이 초과되었습니다.',
      )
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

type ModelListing = RouterListing & {
  id?: string
  name?: string
  supported_parameters?: string[]
  reasoning?: Parameters<typeof routerOptions>[1]
  context_length?: number
  max_model_len?: number
  max_output_tokens?: number
  max_input_tokens?: number
  architecture?: { output_modalities?: string[]; input_modalities?: string[] }
}

export async function listModels(config: ModelConfig, signal?: AbortSignal): Promise<string[]> {
  return (await catalog(config, signal)).map((item) => item.id)
}

const studioModelId = /^[\w-][\w.-]*$/

type StudioPage = {
  models?: {
    name?: string
    displayName?: string
    supportedGenerationMethods?: string[]
    thinking?: unknown
    inputTokenLimit?: number
    outputTokenLimit?: number
  }[]
  nextPageToken?: string
}

async function studioCatalog(config: ModelConfig, signal?: AbortSignal) {
  const models = new Map<string, ModelOption>()
  const query = new URLSearchParams({ pageSize: '1000' })
  const seen = new Set<string>()
  for (;;) {
    const page = await request<StudioPage>(config, '/models?' + query, null, signal, (res) => res.json())
    if (!Array.isArray(page?.models))
      throw new ProviderError('Google AI Studio 모델 목록을 읽을 수 없습니다.')
    for (const item of page.models) {
      const methods = item?.supportedGenerationMethods
      if (!Array.isArray(methods) || !methods.includes('generateContent') || typeof item.name !== 'string')
        continue
      const id = item.name.replace(/^models\//, '')
      // generateContent also serves specialized image and speech models without chat output.
      if (!studioModelId.test(id) || /(?:^|-)(?:embedding|image|tts|live|audio)(?:-|$)/i.test(id)) continue
      const option = models.get(id) ?? { id }
      if (typeof item.displayName === 'string' && item.displayName.trim()) option.name = item.displayName
      if (count(item.inputTokenLimit) && item.inputTokenLimit > 0) option.contextSize = item.inputTokenLimit
      if (validCap(item.outputTokenLimit)) option.info = { ...option.info, maxOutput: item.outputTokenLimit }
      if (typeof item.thinking === 'boolean') option.info = { ...option.info, thinking: item.thinking }
      models.set(id, option)
    }
    const next = page.nextPageToken
    if (!next) return [...models.values()]
    if (typeof next !== 'string' || seen.has(next) || seen.size >= 50)
      throw new ProviderError(
        'Google AI Studio 모델 목록을 끝까지 읽지 못했습니다. 모델 ID를 직접 지정하세요.',
      )
    seen.add(next)
    query.set('pageToken', next)
  }
}

async function catalog(config: ModelConfig, signal?: AbortSignal): Promise<ModelOption[]> {
  if (config.provider === 'google') return studioCatalog(config, signal)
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
  const query = config.provider === 'anthropic' ? '?limit=1000' : ''
  const path = config.provider === 'openrouter' ? '/models/user' : '/models' + query
  return request(config, path, null, signal, async (response) => {
    const data = (await response.json()) as { data?: ModelListing[] } | null
    const items = data?.data
    if (!Array.isArray(items))
      throw new ProviderError('모델 목록을 읽을 수 없습니다. API 기본 주소를 확인하세요.')
    const models = new Map<string, ModelOption>()
    for (const item of items) {
      const id = item?.id
      if (typeof id !== 'string' || !id.trim()) continue
      const option: ModelOption = { id }
      if (validCap(item.max_output_tokens) || validCap(item.max_input_tokens)) {
        option.info = {
          ...(validCap(item.max_output_tokens) ? { maxOutput: item.max_output_tokens } : {}),
          ...(validCap(item.max_input_tokens) ? { maxInput: item.max_input_tokens } : {}),
        }
      }
      if (validCap(item.context_length)) option.contextSize = item.context_length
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
        if (item.reasoning?.supports_max_tokens === true) option.routerBudget = true
        const p = item.pricing
        const info = routerInfo(item)
        if (Object.keys(info).length) option.info = { ...option.info, ...info }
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

type CacheRequest = { preference: PromptCache; prefixLength?: number }
type GenerationConfig = ModelConfig & { info?: ModelInfo; onMemoryFinish?: (reason?: MemoryFinish) => void }

function generationRequest(
  config: GenerationConfig,
  system: string,
  turns: Turn[],
  schema?: object,
  usage = false,
  cache?: CacheRequest,
) {
  const { provider, temperature, maxTokens, reasoningEffort } = config
  const model = config.model.trim()
  if (!model) throw new ProviderError('모델 설정에서 사용할 모델을 선택하세요.')
  const effort = supportsEffort(config, reasoningEffort, config.info) ? reasoningEffort : undefined
  // No breakpoint or write preference on structured memory calls. Only the
  // server's prompt builder supplies the split, never text markers from a work.
  const mode = !schema && roomCacheMode(config, cache?.preference)
  const end = cache?.prefixLength ?? 0
  const instructions =
    mode === 'prefix' && Number.isSafeInteger(end) && end > 0 && end < system.length
      ? [
          { type: 'text', text: system.slice(0, end), cache_control: { type: 'ephemeral' } },
          { type: 'text', text: system.slice(end) },
        ]
      : system
  // Keep database IDs, timestamps and other local metadata off the wire.
  const messages = turns.map(({ role, content }) => ({ role, content }))
  if (provider === 'google' || provider === 'vertex') {
    const raw =
      provider === 'vertex'
        ? model.replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '')
        : model.replace(/^models\//, '')
    if (provider === 'vertex' && !/^[\w-][\w.@-]*$/.test(raw))
      throw new ProviderError('Vertex AI의 Gemini 모델 ID를 확인하세요.')
    if (provider === 'google' && !studioModelId.test(raw))
      throw new ProviderError('Google AI Studio의 모델 목록에서 Gemini 모델 ID를 확인하세요.')
    const name = encodeURIComponent(raw)
    return {
      path: `/models/${name}:streamGenerateContent?alt=sse`,
      body: {
        systemInstruction: { parts: [{ text: system }] },
        ...(mode === 'no-write' && { cacheControl: { mode: 'OFF' } }),
        contents: messages.map(({ role, content }) => ({
          role: role === 'assistant' ? 'model' : 'user',
          parts: [{ text: content }],
        })),
        generationConfig: {
          temperature,
          maxOutputTokens: maxTokens,
          ...(effort ? { thinkingConfig: { thinkingLevel: effort.toUpperCase() } } : {}),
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
        system: instructions,
        messages,
        stream: true,
        max_tokens: maxTokens,
        ...(schema ? { output_config: { format: { type: 'json_schema', schema } } } : {}),
      },
    }
  }
  const openai = provider === 'openai'
  const reasoning =
    openai && (/^(?:o\d|gpt-(?:[5-9]|sol))/i.test(model) || !!config.info?.reference?.levels?.length)
  if (
    provider === 'openrouter' &&
    typeof config.routerReasoning === 'number' &&
    config.routerReasoning >= maxTokens
  )
    throw new ProviderError('모델 배정의 추론 예산은 현재 총 출력 한도보다 작아야 합니다.')
  return {
    path: '/chat/completions',
    body: {
      model,
      messages: [{ role: reasoning ? 'developer' : 'system', content: instructions }, ...messages],
      stream: true,
      // OpenRouter always includes usage. Other compatible servers may reject this field.
      ...(usage && (openai || provider === 'lmstudio') ? { stream_options: { include_usage: true } } : {}),
      ...(openai && effort ? { reasoning_effort: effort } : {}),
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

type TextPart = { type?: string; text?: string; thought?: boolean; stop_reason?: string }
type Completion = {
  annotations?: unknown
  content?: string | null
  reasoning?: string
  reasoning_content?: string
  reasoning_details?: unknown[]
  refusal?: string
}
type ClaudeUsage = {
  input_tokens?: number
  cache_creation_input_tokens?: number
  cache_read_input_tokens?: number
  output_tokens?: number
  output_tokens_details?: { thinking_tokens?: number }
}
type Packet = {
  service_tier?: unknown
  stop_reason?: string
  error?: ServerError
  type?: string
  delta?: TextPart
  content?: TextPart[]
  candidates?: {
    content?: { parts?: TextPart[] }
    finishReason?: string
    groundingMetadata?: GroundingMetadata
  }[]
  usageMetadata?: {
    serviceTier?: unknown
    promptTokenCount?: number
    cachedContentTokenCount?: number
    candidatesTokenCount?: number
    thoughtsTokenCount?: number
    totalTokenCount?: number
    toolUsePromptTokenCount?: number
  }
  promptFeedback?: { blockReason?: string }
  choices?: { delta?: Completion; message?: Completion; finish_reason?: string; error?: ServerError }[]
  message?: { usage?: ClaudeUsage }
  usage?: ClaudeUsage & {
    prompt_tokens?: number
    cost?: number
    server_tool_use_details?: { web_search_requests?: number }
    prompt_tokens_details?: { cached_tokens?: number; cache_write_tokens?: number }
    completion_tokens?: number
    completion_tokens_details?: { reasoning_tokens?: number }
  }
}

function count(n: number | undefined): n is number {
  return typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
}

// A breakdown belongs to a particular total. A new total without details
// invalidates an earlier reasoning count, including a provisional zero.
function updateOutput(counts: TokenUsage, output?: number, reasoning?: number) {
  if (count(output) && output !== counts.output) {
    counts.output = output
    delete counts.reasoning
    delete counts.visible
  }
  if (count(reasoning)) counts.reasoning = reasoning
}

function updateInput(counts: TokenUsage, input?: number, read?: number, write?: number) {
  if (count(input) && input !== counts.input) {
    if (counts.input !== undefined) {
      delete counts.cacheRead
      delete counts.cacheWrite
    }
    counts.input = input
  }
  if (count(read)) counts.cacheRead = read
  if (count(write)) counts.cacheWrite = write
}

// Each provider reports cumulative totals. Never add repeated SSE frames, and
// keep missing fields distinct from an explicit zero.
function recordUsage(provider: Provider, counts: TokenUsage, packet: Packet) {
  if (provider === 'google' || provider === 'vertex') {
    const meta = packet.usageMetadata
    if (!meta) return
    updateInput(counts, meta.promptTokenCount, meta.cachedContentTokenCount)
    const visible = meta.candidatesTokenCount
    const reasoning = meta.thoughtsTokenCount
    const tool = meta.toolUsePromptTokenCount ?? 0
    if (count(visible) && count(reasoning)) {
      updateOutput(counts, visible + reasoning, reasoning)
    } else if (count(meta.totalTokenCount) && count(counts.input) && count(tool)) {
      const generated = meta.totalTokenCount - counts.input - tool
      if (generated >= (visible ?? reasoning ?? 0)) updateOutput(counts, generated, reasoning)
    } else if (count(visible) || count(reasoning)) {
      delete counts.output
      delete counts.reasoning
      delete counts.visible
      if (count(reasoning)) counts.reasoning = reasoning
    }
    if (count(visible)) counts.visible = visible
    return
  }
  if (provider === 'anthropic') {
    const usage = packet.message?.usage ?? packet.usage
    if (!usage) return
    const input = usage.input_tokens
    const created = usage.cache_creation_input_tokens ?? counts.cacheWrite ?? 0
    const cached = usage.cache_read_input_tokens ?? counts.cacheRead ?? 0
    if (count(usage.cache_read_input_tokens)) counts.cacheRead = cached
    if (count(usage.cache_creation_input_tokens)) counts.cacheWrite = created
    if (count(input) && count(created) && count(cached) && count(input + created + cached))
      counts.input = input + created + cached
    // The message_start count is provisional. message_delta reports the total.
    if (packet.type !== 'message_start')
      updateOutput(counts, usage.output_tokens, usage.output_tokens_details?.thinking_tokens)
    return
  }
  const usage = packet.usage
  if (!usage) return
  updateInput(
    counts,
    usage.prompt_tokens,
    usage.prompt_tokens_details?.cached_tokens,
    usage.prompt_tokens_details?.cache_write_tokens,
  )
  if (
    provider === 'openrouter' &&
    typeof usage.cost === 'number' &&
    Number.isFinite(usage.cost) &&
    usage.cost >= 0
  )
    counts.costUsd = usage.cost
  updateOutput(counts, usage.completion_tokens, usage.completion_tokens_details?.reasoning_tokens)
}

// Keep only a boolean, never the model's private reasoning.
class RouterReply {
  reasoning = false

  inspect(packet: Packet) {
    const choice = packet.choices?.[0]
    if (packet.error || choice?.error || packet.type === 'error' || choice?.finish_reason === 'error')
      throw routerError(packet.error ?? choice?.error)
    const part = choice?.delta ?? choice?.message
    if (choice?.finish_reason === 'content_filter' || part?.refusal)
      throw new ProviderError('OpenRouter 모델 제공업체의 콘텐츠 필터로 답변이 제한되었습니다.')
    this.reasoning ||= !!(part?.reasoning || part?.reasoning_content || part?.reasoning_details?.length)
  }

  empty(maxTokens: number, reachedLimit: boolean, memory: boolean, counts: TokenUsage) {
    const format = (n: number) => n.toLocaleString('ko-KR')
    const destination = memory
      ? '채팅방 설정 → 입출력에서 기억 총 출력 한도를'
      : '채팅방 설정 → 입출력에서 총 출력 한도를'
    const limit = reachedLimit || (counts.output ?? 0) >= maxTokens
    const start = limit
      ? `OpenRouter가 답변을 쓰기 전에 출력 한도(${format(maxTokens)}토큰)에 도달했습니다.`
      : 'OpenRouter가 답변 본문을 보내지 않았습니다.'
    if (counts.reasoning || this.reasoning) {
      const usage =
        counts.output && counts.reasoning
          ? `출력 ${format(counts.output)}토큰 중 ${format(counts.reasoning)}토큰을 추론에 썼습니다.`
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
  config: GenerationConfig,
  system: string,
  messages: Turn[],
  onDelta: (chunk: string) => void,
  signal?: AbortSignal,
  schema?: object,
  onUsage?: (counts: TokenUsage) => void,
  cache?: CacheRequest,
  tier?: { requested: RequestedTier; info?: FlexInfo; received: (actual: ServiceTier) => void },
  search?: SearchChat,
): Promise<string> {
  const engine = search?.routerEngine
  if (
    search &&
    (schema ||
      !supportsSearchChat(config, config.info) ||
      (config.provider === 'openrouter' ? !engine || !routerSearchEngines.includes(engine) : !!engine))
  )
    throw new ProviderError('이 요청에는 서치챗을 사용할 수 없습니다.')
  const { path, body: base } = generationRequest(config, system, messages, schema, !!onUsage, cache)
  const tool = engine
    ? { type: 'openrouter:web_search', parameters: { engine } }
    : config.provider === 'vertex'
      ? { googleSearch: {} }
      : { google_search: {} }
  const baseBody = search ? { ...base, tools: [tool] } : base
  const flex = tier?.requested === 'flex'
  if (flex && !flexTarget(config, tier?.info))
    throw new ProviderError('현재 모델은 Flex를 지원하지 않습니다.')
  const body = flex
    ? { ...baseBody, service_tier: 'flex' }
    : tier && (config.provider === 'openrouter' || config.provider === 'openai')
      ? { ...baseBody, service_tier: 'default' }
      : baseBody
  return request(config, path, body, signal, async (response, abort) => {
    if (tier && config.provider === 'google') {
      const header = reportedTier(response.headers.get('x-gemini-service-tier'))
      if (header) tier.received(header)
    }
    let result = ''
    const counts: TokenUsage = {}
    let complete = false
    let finish: MemoryFinish | undefined
    const router = config.provider === 'openrouter' ? new RouterReply() : undefined
    const json = response.headers.get('Content-Type')?.includes('application/json')
    function report(usage: TokenUsage) {
      abort.throwIfAborted()
      if (usage.output !== undefined && usage.reasoning !== undefined) {
        if (usage.reasoning <= usage.output) usage.visible = usage.output - usage.reasoning
        else delete usage.reasoning
      }
      if (Object.keys(usage).length) onUsage?.(usage)
    }
    function consume(packet: Packet) {
      abort.throwIfAborted()
      if (search?.routerEngine) {
        const choice = packet?.choices?.[0]
        search.observeRouter(
          choice?.delta?.annotations ?? choice?.message?.annotations,
          packet?.usage?.server_tool_use_details?.web_search_requests,
        )
      } else search?.observe(packet?.candidates?.[0]?.groundingMetadata)
      if (tier) {
        const actual = reportedTier(
          config.provider === 'google' ? packet?.usageMetadata?.serviceTier : packet?.service_tier,
        )
        if (actual) tier.received(actual)
      }
      let part
      try {
        if (flex) {
          const status = Number(packet?.error?.code ?? packet?.choices?.[0]?.error?.code)
          if (status === 429 || status === 503) throw flexUnavailable(status)
        }
        if (packet) router?.inspect(packet)
        part = extract(config.provider, packet)
      } catch (error) {
        // A rejection can still be billed. Only trust counters on the terminal
        // error itself, never provisional counters from an earlier SSE frame.
        const choice = packet?.choices?.[0]
        const terminal =
          json ||
          packet?.error ||
          packet?.type === 'error' ||
          choice?.error ||
          choice?.finish_reason ||
          packet?.promptFeedback?.blockReason ||
          packet?.candidates?.[0]?.finishReason
        if (packet && terminal && error instanceof ProviderError) {
          const rejected: TokenUsage = {}
          recordUsage(config.provider, rejected, packet)
          report(rejected)
        }
        throw error
      }
      const { text, done } = part
      recordUsage(config.provider, counts, packet)
      const rawFinish =
        config.provider === 'google' || config.provider === 'vertex'
          ? packet.candidates?.[0]?.finishReason
          : config.provider === 'anthropic'
            ? (packet.delta?.stop_reason ?? packet.stop_reason)
            : packet.choices?.[0]?.finish_reason
      const reason = memoryFinishReasons.find((item) => item === rawFinish)
      if (reason && !outputLimitReached(finish)) finish = reason
      complete ||= done
      if (typeof text === 'string' && text.length) {
        result += text
        onDelta(text)
      }
    }
    if (json) {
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
    report(counts)
    // Only a completed memory stream reaches the extractor. Even an explicit
    // output limit can coincide with perfectly valid JSON.
    if (schema && config.onMemoryFinish) {
      config.onMemoryFinish(finish)
      return result
    }
    const reachedLimit = outputLimitReached(finish)
    if (!result.trim() && router) throw router.empty(config.maxTokens, reachedLimit, !!schema, counts)
    if (!result.trim() && reachedLimit && (config.provider === 'google' || config.provider === 'vertex'))
      throw new ProviderError(
        'Gemini가 답변을 쓰기 전에 출력 한도에 도달했습니다. 총 출력 한도를 늘리거나 추론 수준을 낮춰 보세요.',
      )
    if (!result.trim() && reachedLimit && config.provider === 'lmstudio') {
      throw new ProviderError(
        '답변을 쓰기 전에 출력 한도에 도달했습니다. 채팅방 설정 → 입출력에서 총 출력 한도를 늘리거나 지원 모델의 추론을 끄세요.',
      )
    }
    if (!result.trim())
      throw new ProviderError('모델이 텍스트를 반환하지 않았습니다. 모델과 최대 출력 토큰을 확인하세요.')
    return result
  })
}
