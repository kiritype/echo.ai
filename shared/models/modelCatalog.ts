import router from '../../openrouter-models.json' with { type: 'json' }
import reference from '../../model-catalog.json' with { type: 'json' }
import type {
  ModelBudget,
  ModelConfig,
  ModelInfo,
  ModelOption,
  Rates,
  Settings,
  ModelConnection,
  CatalogEntry,
  Prefs,
} from '../types.ts'
import type { TokenUsage } from '../chat/tokenReceipt.ts'
import { vertexTarget } from './vertexTarget.ts'
import { activeModel, type Role } from './modelRoutes.ts'
import { routerOptions } from './openRouterReasoning.ts'
import { validCap } from './catalogSource.ts'
import { currentFlex, flashRates, flexProvider } from './serviceTier.ts'

type Route = Pick<ModelConfig, 'connectionId' | 'model' | 'provider' | 'baseUrl'>
const same = (m: Route, x: { connectionId: string; model: string }) =>
  x.connectionId === m.connectionId && x.model === m.model
export const publicModels = (c: ModelConnection) => {
  if (c.provider === 'openrouter') return Object.keys(router.models)
  if (c.provider === 'google' || c.provider === 'vertex') return Object.keys(reference[c.provider])
  return []
}
function builtin(m: Route): ModelInfo {
  const key =
    m.provider === 'vertex' && vertexTarget(m.baseUrl)?.location !== 'global' ? 'vertexRegional' : m.provider
  const entries: Record<string, ModelInfo> | undefined =
    key === 'openrouter'
      ? router.models
      : key === 'google' || key === 'vertex' || key === 'vertexRegional'
        ? reference[key]
        : undefined
  const id =
    key === 'openrouter'
      ? m.model
      : m.model.replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '')
  if (key === 'google' && id === 'gemini-3.8-flash') return { rates: flashRates(), checkedAt: '2026-12-19' }
  return entries && Object.hasOwn(entries, id)
    ? {
        ...entries[id],
        checkedAt: entries[id].checkedAt ?? (key === 'openrouter' ? router.asOf : reference.asOf),
      }
    : {}
}
export function liveInfo(c: Pick<ModelConnection, 'provider'>, o: ModelOption): ModelInfo {
  const info: ModelInfo = { ...o.info }
  if (c.provider === 'openrouter') info.routerOptions = o.routerOptions ?? routerOptions(o.id)
  if (validCap(o.contextSize)) {
    if (c.provider === 'google') info.maxInput = o.contextSize
    else info.contextWindow = info.contextWindow ?? o.contextSize
  }
  return info
}
export function modelInfo(s: Pick<Settings, 'modelCatalog'>, m: Route, option?: ModelOption): ModelInfo {
  const fixed = builtin(m)
  const cached = s.modelCatalog?.find((x) => same(m, x))?.info
  const fresh = option && option.id === m.model ? liveInfo(m, option) : undefined
  const observed = fresh && Object.keys(fresh).length ? fresh : cached
  const info = { ...fixed, ...observed }
  const flex = fresh?.flex ?? cached?.flex
  if (flex && flex.provider === flexProvider(m)) {
    info.flex = currentFlex(flex)
    if (info.flex.standard) info.rates = info.flex.standard
  } else delete info.flex
  // A catalog can report the maximum across long-decode segments. Echo streams one segment.
  if ((m.provider === 'google' || m.provider === 'vertex') && fixed.maxOutput)
    info.maxOutput = Math.min(fixed.maxOutput, info.maxOutput ?? Infinity)
  return info
}
export function cacheModels(s: Settings, catalogs: Record<string, { options: ModelOption[] }>) {
  const entries: CatalogEntry[] = []
  const ids = new Set<string>()
  function put(item: CatalogEntry) {
    const key = JSON.stringify([item.connectionId, item.model])
    if (ids.has(key) || !item.model || item.model.length > 200 || item.model !== item.model.trim()) return
    ids.add(key)
    entries.push(item)
  }
  const dated = new Date().toISOString().slice(0, 10)
  for (const c of s.connections ?? []) {
    const previous = new Map(
      (s.modelCatalog ?? []).filter((e) => e.connectionId === c.id).map((e) => [e.model, e.info.flex]),
    )
    for (const o of catalogs[c.id]?.options ?? []) {
      const info = liveInfo(c, o)
      // A partial lookup must not erase the last verified tier (including a negative result).
      const prior = previous.get(o.id)
      if (!info.flex && prior && prior.provider === flexProvider(c)) info.flex = prior
      if (Object.keys(info).length)
        put({ connectionId: c.id, model: o.id, info: { ...info, checkedAt: dated } })
    }
    for (const old of s.modelCatalog ?? []) if (old.connectionId === c.id) put(old)
  }
  const scene = s.illustration?.promptModel
  const selected = (e: CatalogEntry) =>
    Number(
      same(s.chat, e) ||
        same(s.memory, e) ||
        (scene?.source === 'custom' && scene.connectionId === e.connectionId && scene.model === e.model),
    )
  return entries.sort((a, b) => selected(b) - selected(a)).slice(0, 3000)
}

export function limits(info: ModelInfo, output: number) {
  const maxInput = Math.min(
    info.maxInput ?? Infinity,
    info.contextWindow === undefined ? Infinity : Math.max(0, info.contextWindow - output),
  )
  const maxOutput = Math.min(
    info.maxOutput ?? Infinity,
    info.contextWindow === undefined ? Infinity : Math.max(0, info.contextWindow - 1024),
  )
  return {
    maxInput: Number.isFinite(maxInput) ? maxInput : undefined,
    maxOutput: Number.isFinite(maxOutput) ? maxOutput : undefined,
  }
}
export function roomInput(s: Settings, limit?: Prefs['inputLimit']) {
  return limit &&
    limit.connectionId === (s.chat.connectionId ?? 'legacy-chat') &&
    limit.model === s.chat.model
    ? limit.tokens
    : undefined
}
export function requestBudget(s: Settings, role: Role, roomOutput?: number, limit?: Prefs['inputLimit']) {
  const m = activeModel(s, role)
  const info = modelInfo(s, m)
  const output = roomOutput ?? m.maxTokens
  const { maxInput, maxOutput } = limits(info, output)
  const input = role === 'chat' ? (roomInput(s, limit) ?? s.contextSize) : s.memorySize
  const label = role === 'chat' ? '대화' : '기억'
  if (maxOutput !== undefined && output > maxOutput)
    throw new Error(
      label + ' 모델의 총 출력 한도를 ' + maxOutput.toLocaleString('ko-KR') + '토큰 이하로 낮춰 주세요.',
    )
  if (maxInput !== undefined && maxInput < 1024)
    throw new Error(label + ' 입력 공간이 부족합니다. 총 출력 한도를 낮춰 주세요.')
  // Existing rooms can reserve a different output size from the default for new rooms.
  return { info, output, input: Math.min(input, maxInput ?? Infinity) }
}

export function rememberBudgets(s: Settings) {
  const budgets: ModelBudget[] = []
  for (const role of ['chat', 'memory'] as const) {
    const { connectionId, model, maxTokens } = activeModel(s, role)
    const input = role === 'chat' ? s.contextSize : s.memorySize
    if (connectionId && model && validCap(input) && input >= 1024 && validCap(maxTokens) && maxTokens >= 128)
      budgets.push({ role, connectionId, model, input, output: maxTokens })
  }
  for (const previous of s.modelBudgets ?? []) {
    if (!s.connections?.some((c) => c.id === previous.connectionId)) continue
    if (
      !budgets.some(
        (x) =>
          x.role === previous.role && x.connectionId === previous.connectionId && x.model === previous.model,
      )
    )
      budgets.push(previous)
  }
  return budgets.slice(0, 1000)
}
export function usd(value?: number) {
  if (value === undefined || !Number.isFinite(value)) return '미확인'
  if (value > 0 && value < 1e-8) return '$0.00000001 미만'
  return '$' + value.toLocaleString('en-US', { maximumFractionDigits: 8 })
}
export function priceLabel(r: Rates | undefined, format = usd) {
  return (
    '입력 ' +
    format(r?.input) +
    ' · 출력 ' +
    format(r?.output) +
    ' / 100만' +
    (r?.request ? ' · 요청당 ' + format(r.request) : '') +
    (r?.variable ? ' · 조건별 요율' : '')
  )
}
export function costUsd(r: Rates | undefined, u: TokenUsage) {
  if (u.costUsd !== undefined) return u.costUsd
  if (r?.input === undefined || r.output === undefined || u.input === undefined || u.output === undefined)
    return
  const read = u.cacheRead ?? 0,
    write = u.cacheWrite ?? 0,
    reasoning = u.reasoning ?? 0
  if (read + write > u.input || reasoning > u.output) return
  const cost =
    (u.input - read - write) * r.input +
    read * (r.cacheRead ?? r.input) +
    write * (r.cacheWrite ?? r.input) +
    (u.output - reasoning) * r.output +
    reasoning * (r.reasoning ?? r.output)
  return cost / 1e6 + (r.request ?? 0)
}
export function inputQuote(r: Rates | undefined, input: number, output: number) {
  return {
    estimatedInputCostUsd: r?.input === undefined ? undefined : (input * r.input) / 1e6,
    estimatedCostUsd: costUsd(r, { input, output }),
  }
}
