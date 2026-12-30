import https from 'node:https'
import { Readable } from 'node:stream'
import type { ModelConfig, Provider, Turn } from '../../shared/models/config.ts'
import type { ModelOption } from '../../shared/types.ts'
import { routerInfo, validCap, type RouterListing } from '../../shared/models/catalogSource.ts'
import type { TokenUsage } from '../../shared/chat/tokenReceipt.ts'
import { memoryFinishReasons, outputLimitReached, type MemoryFinish } from '../../shared/chat/memoryOutput.ts'
import { googleStudioUrl, needsStudioReset } from '../../shared/models/modelRoutes.ts'
import { routerSearchEngines, supportsSearchChat } from '../../shared/models/searchChat.ts'
import type { SearchChat } from './searchChat.ts'
import { flexTarget } from '../../shared/models/serviceTier.ts'
import { routerOptions } from '../../shared/models/openRouterReasoning.ts'
import { vertexCatalog, vertexHeaders, VertexError } from './vertex.ts'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'
import {
  flexUnavailable,
  ProviderError,
  routerError,
  statusHints,
  studioError,
  type ServerError,
} from './providerErrors.ts'
import {
  count,
  type CacheRequest,
  type GenerationConfig,
  type PrepareGeneration,
  type TierRequest,
} from './generation/protocol.ts'
import { anthropic } from './generation/anthropic.ts'
import { chatCompletions } from './generation/chatCompletions.ts'
import { gemini, studioModelId, vertexInteractions } from './generation/gemini.ts'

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

// Parse only a bounded error payload. No upstream text, URLs, or headers go into the job journal.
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
    const target = config.provider === 'vertex' && path.startsWith('https://') ? path : base + path
    if (config.provider === 'vertex' && new URL(target).origin !== new URL(base).origin)
      throw new ProviderError('Vertex AI 프로젝트 ID와 위치를 확인하세요.')
    const headers =
      config.provider === 'vertex' ? await vertexHeaders(base, config.apiKey, abort) : headersFor(config)
    if (body) headers.set('Content-Type', 'application/json')
    if (flex && config.provider === 'google') headers.set('X-Server-Timeout', String(flexTimeoutSeconds))
    const response = flex
      ? await flexPost(base + path, headers, JSON.stringify(body), abort)
      : await fetch(target, {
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
        // A negative provider quote is explicitly dynamic. Keep it from
        // falling back to a fixed offline price for the same model.
        if (p && [p.prompt, p.completion].some((value) => Number(value) < 0))
          info.rates = { ...info.rates, variable: true }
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

// The connection determines the wire format. Gemini and Claude through
// OpenRouter both use Chat Completions on each side of the call.
const protocols: Record<Provider, PrepareGeneration> = {
  google: gemini,
  vertex: gemini,
  anthropic,
  openai: chatCompletions,
  openrouter: chatCompletions,
  lmstudio: chatCompletions,
  strata: chatCompletions,
  custom: chatCompletions,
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
  tier?: TierRequest,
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
  const interactions = cache?.mode === 'interactions'
  if (interactions && (schema || search || tier))
    throw new ProviderError('이 요청에 캐시 최적화를 사용할 수 없습니다.')
  const model = config.model.trim()
  if (!interactions && !model) throw new ProviderError('모델 설정에서 사용할 모델을 선택하세요.')
  if (!Object.hasOwn(protocols, config.provider)) throw new ProviderError('지원하지 않는 제공자입니다.')
  const prepare = interactions ? vertexInteractions : protocols[config.provider]
  const protocol = prepare({
    config,
    model,
    system,
    schema,
    usage: !!onUsage,
    cache,
    tier,
    search,
    // Keep database IDs, timestamps and other local metadata off the wire.
    messages: messages.map(({ role, content }) => ({ role, content })),
  })
  if (tier?.requested === 'flex' && !flexTarget(config, tier.info))
    throw new ProviderError('현재 모델은 Flex를 지원하지 않습니다.')
  return request(config, protocol.path, protocol.body, signal, async (response, abort) => {
    protocol.onHeaders?.(response.headers)
    let result = ''
    const counts: TokenUsage = {}
    let complete = false
    let finish: MemoryFinish | undefined
    let interrupted = false
    const json = !!response.headers.get('Content-Type')?.includes('application/json')
    function report(usage: TokenUsage) {
      abort.throwIfAborted()
      if (usage.output !== undefined && usage.reasoning !== undefined) {
        if (usage.reasoning <= usage.output) usage.visible = usage.output - usage.reasoning
        else delete usage.reasoning
      }
      if (Object.keys(usage).length) onUsage?.(usage)
    }
    const stream = { counts, json, report }
    function consume(packet: unknown) {
      abort.throwIfAborted()
      const { text, done, finish: rawFinish } = protocol.consume(packet, stream)
      const reason = memoryFinishReasons.find((item) => item === rawFinish)
      if (rawFinish && (!reason || reason === 'stop_sequence')) interrupted = true
      if (reason && !outputLimitReached(finish)) finish = reason
      complete ||= !!done
      if (typeof text === 'string' && text.length) {
        result += text
        onDelta(text)
      }
    }
    if (json) {
      // Some compatible servers ignore stream=true and return a single completion.
      consume(await response.json())
      if (!protocol.explicitCompletion) complete = true
    } else {
      for await (const data of events(response)) {
        if (data === '[DONE]') {
          if (!protocol.explicitCompletion) complete = true
          break
        }
        if (data) consume(JSON.parse(data))
        if (protocol.explicitCompletion && complete) break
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
    if (!schema && (reachedLimit || interrupted))
      config.onIncompleteAnswer?.(reachedLimit ? 'limit' : 'incomplete')
    if (!result.trim())
      throw (
        protocol.emptyError?.(reachedLimit, counts) ??
        new ProviderError('모델이 텍스트를 반환하지 않았습니다. 모델과 최대 출력 토큰을 확인하세요.')
      )
    return result
  })
}
