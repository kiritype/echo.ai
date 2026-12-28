import { randomUUID } from 'node:crypto'
import {
  activeModel,
  connectedSettings,
  consentScope,
  mobileKeylessConnection,
  needsStudioReset,
  runsLocally,
  type Role,
} from '../../shared/models/modelRoutes.ts'
import { keyMask, type ModelConfig, type ModelConnection, type Settings } from '../../shared/types.ts'
import { DEFAULT_URLS } from './providers.ts'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'
import { modelRef, uniqueChoices } from '../../shared/models/modelChoices.ts'
import { rememberBudgets, requestBudget } from '../../shared/models/modelCatalog.ts'

type Credentials = Pick<ModelConfig, 'provider' | 'baseUrl' | 'apiKey'>

// Work only with the masked representation. A phone can select a connection
// but cannot redirect it, clear its key, or submit an OAuth/key value.
function sameCredentials(a: Credentials, b: Credentials) {
  return a.apiKey === b.apiKey && a.provider === b.provider && a.baseUrl === b.baseUrl
}

export function mobileModelAllowed(config: ModelConfig, saved: Settings, role: Role) {
  const current = connectedSettings(forStorage(saved, true))
  const previous = config.connectionId
    ? current.connections.find((item) => item.id === config.connectionId)
    : current[role]
  if (previous && sameCredentials(config, previous)) return true
  return (!previous || mobileKeylessConnection(previous)) && mobileKeylessConnection(config)
}

export function mobileSettingsAllowed(next: Settings, saved: Settings) {
  const masked = forStorage(saved, true)
  if (!next.connections) {
    return (
      !masked.connections &&
      sameCredentials(next.chat, masked.chat) &&
      sameCredentials(next.memory, masked.memory)
    )
  }
  const old = connectedSettings(masked).connections
  const connections = next.connections
  for (const item of old) {
    if (mobileKeylessConnection(item)) continue
    const replacement = connections.find((c) => c.id === item.id)
    if (
      !replacement ||
      !sameCredentials(replacement, item) ||
      !!replacement.requiresKey !== !!item.requiresKey
    )
      return false
  }
  for (const item of connections) {
    const previous = old.find((c) => c.id === item.id)
    if ((!previous || mobileKeylessConnection(previous)) && !mobileKeylessConnection(item)) return false
  }
  return [next.chat, next.memory].every((cfg) => {
    const item = connections.find((c) => c.id === cfg.connectionId)
    return item && sameCredentials({ ...cfg, apiKey: cfg.apiKey || item.apiKey }, item)
  })
}

function resolveKey<T extends Credentials>(config: T, previous?: Credentials): T {
  if (needsStudioReset(config))
    throw new Error('Google AI Studio는 Gemini API 공식 주소만 사용합니다. 연결 관리에서 주소를 변경하세요.')
  if (config.provider === 'vertex' && !vertexTarget(config.baseUrl))
    throw new Error('Vertex AI 프로젝트 ID와 위치를 확인하세요.')
  if (config.provider === 'openrouter' && config.baseUrl && config.baseUrl !== DEFAULT_URLS.openrouter)
    throw new Error('OpenRouter는 공식 API 주소만 사용합니다.')
  if (config.apiKey !== keyMask) return config
  if (!previous?.apiKey || config.provider !== previous.provider || config.baseUrl !== previous.baseUrl)
    throw new Error('연결 정보가 변경되었습니다. API 키를 다시 입력하세요.')
  return { ...config, apiKey: previous.apiKey }
}

export function resolveConfig(config: ModelConfig, saved: Settings, slot: Role) {
  const old = config.connectionId
    ? connectedSettings(saved).connections.find((item) => item.id === config.connectionId)
    : saved[slot]
  return resolveKey(config, old)
}

export function forStorage(settings: Settings, mask = false): Settings {
  const clean = <T extends Credentials>(cfg: T) => ({ ...cfg, apiKey: mask && cfg.apiKey ? keyMask : '' })
  return {
    ...settings,
    chat: clean(settings.chat),
    memory: clean(settings.memory),
    ...(settings.connections && { connections: settings.connections.map(clean) }),
  }
}

export function resolveSettings(s: Settings, saved: Settings): Settings {
  if (!s.connections) {
    if (saved.connections?.length || s.chat.connectionId || s.memory.connectionId)
      throw new Error('연결 목록이 변경되었습니다. 설정을 다시 열어 주세요.')
    return { ...s, chat: resolveKey(s.chat, saved.chat), memory: resolveKey(s.memory, saved.memory) }
  }
  const old = connectedSettings(saved).connections
  const connections = s.connections.map((item) => {
    const previous = old.find((entry) => entry.id === item.id)
    const { routeId: _ignored, ...config } = resolveKey(item, previous)
    if (config.provider === 'custom' && !config.baseUrl) throw new Error('호환 API 주소를 입력하세요.')
    const routeId =
      previous && previous.provider === config.provider && previous.baseUrl === config.baseUrl
        ? previous.routeId
        : randomUUID()
    return {
      ...config,
      ...(routeId && { routeId }),
      requiresKey: !!config.apiKey || config.requiresKey === true,
    }
  })
  // Derive credentials from the connection, never from the model assignment.
  const bind = (cfg: ModelConfig) => {
    const item = connections.find((entry) => entry.id === cfg.connectionId)
    if (!item || cfg.provider !== item.provider || cfg.baseUrl !== item.baseUrl)
      throw new Error('모델 배정에서 연결 정보를 확인하세요.')
    return { ...cfg, apiKey: item.apiKey }
  }
  const result = { ...s, connections, chat: bind(s.chat), memory: bind(s.memory) }
  const unchanged = connections.filter(
    (c) =>
      !old.some((prev) => prev.id === c.id && (prev.provider !== c.provider || prev.baseUrl !== c.baseUrl)),
  )
  const previous = connectedSettings(saved)
  const prior = uniqueChoices(unchanged, modelRef(previous.chat), saved.recentModels ?? [])
  result.recentModels = uniqueChoices(connections, modelRef(result.chat), prior).slice(0, 8)
  // The editor drops favorites for the previous endpoint immediately. Keep new picks made
  // after editing a URL, even if the user applies connection and model changes together.
  result.modelFavorites = uniqueChoices(connections, s.modelFavorites ?? [])
  if (result.modelCatalog)
    result.modelCatalog = result.modelCatalog.filter((x) => connections.some((c) => c.id === x.connectionId))
  result.modelBudgets = rememberBudgets(result)
  for (const role of ['chat', 'memory'] as const) {
    const { input } = requestBudget(result, role)
    const requested = role === 'chat' ? result.contextSize : result.memorySize
    if (input < requested)
      throw new Error(
        (role === 'chat' ? '대화' : '기억') +
          ' 입력 한도를 ' +
          input.toLocaleString('ko-KR') +
          '토큰 이하로 줄여 주세요.',
      )
  }
  if (result.externalConsent !== consentScope(result)) delete result.externalConsent
  return result
}

export function connectionUnchanged(current: ModelConnection, next: Settings) {
  const replacement = connectedSettings(next).connections.find((item) => item.id === current.id)
  return !!replacement && sameCredentials(current, replacement)
}

export function checkBusyConnections(saved: Settings, next: Settings, busy: (id: string) => boolean) {
  for (const current of connectedSettings(saved).connections) {
    if (busy(current.id) && !connectionUnchanged(current, next))
      throw new Error('처리 중인 작업에서 사용 중인 연결입니다. 작업이 끝나면 변경해 주세요.')
  }
}

export function assertModelConsent(settings: Settings, slot: Role) {
  const cfg = activeModel(settings, slot)
  if (!cfg.model.trim()) throw new Error('채팅방 설정 → 입출력에서 연결과 모델을 다시 선택하세요.')
  const connection: ModelConnection | undefined = settings.connections?.find(
    (item) => item.id === cfg.connectionId,
  )
  if (!runsLocally(cfg) && (!settings.externalConsent || consentScope(settings) !== settings.externalConsent))
    throw new Error('채팅방 설정 → 입출력에서 외부 전송 범위를 확인하고 동의해 주세요.')
  if (!cfg.apiKey && connection?.requiresKey)
    throw new Error('전체 설정의 연결 관리에서 API 키를 다시 입력하거나 승인해 주세요.')
}
