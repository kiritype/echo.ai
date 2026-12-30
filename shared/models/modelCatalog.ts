import { defaultMessage } from '../i18n.ts'
import {
  appliedFeatures,
  bundledReference,
  currentPrices,
  featureProvider,
  referenceEntry,
  referenceProvider,
  routerReference,
} from './reference.ts'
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
import { activeModel, type Role } from './modelRoutes.ts'
import { routerOptions } from './openRouterReasoning.ts'
import { validCap } from './catalogSource.ts'
import { currentFlex, flexTarget, flexProvider } from './serviceTier.ts'

type Route = Pick<ModelConfig, 'connectionId' | 'model' | 'provider' | 'baseUrl'>
// Match the resource name returned by models.list. Distinct IDs can share a
// published price and levels, but not the capabilities observed for one ID.
export function catalogModelId({ provider, model }: Pick<Route, 'provider' | 'model'>) {
  if (provider === 'vertex')
    return model.trim().replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '')
  return provider === 'google' ? model.trim().replace(/^models\//, '') : model
}
function matchesCatalogEntry(m: Pick<Route, 'connectionId' | 'provider' | 'model'>) {
  const id = catalogModelId(m)
  const resource = m.provider === 'google' ? 'models/' + id : m.model
  return (entry: CatalogEntry) =>
    entry.connectionId === m.connectionId && (entry.model === id || entry.model === resource)
}
export function cachedModelInfo(s: Pick<Settings, 'modelCatalog'>, m: Route) {
  return s.modelCatalog?.find(matchesCatalogEntry(m))?.info
}
export const publicModels = (c: ModelConnection) => {
  if (c.provider === 'openrouter') return Object.keys(bundledReference.openrouter?.models ?? {})
  if (c.provider === 'google' || c.provider === 'vertex')
    return Object.entries(bundledReference[c.provider])
      .filter(([, row]) => row.rates || row.contextWindow || row.maxInput || row.maxOutput)
      .map(([id]) => id)
  return []
}
function builtin(m: Route): ModelInfo {
  const provider = referenceProvider(m)
  if (!provider) return {}
  const entry = referenceEntry(bundledReference, provider, m.model)
  if (!entry) return {}
  const { rates } = currentPrices(entry)
  const info: ModelInfo = {}
  if (rates) {
    info.rates = rates
    info.checkedAt = entry.asOf ?? bundledReference.asOf
  }
  if (entry.contextWindow) info.contextWindow = entry.contextWindow
  if (entry.maxInput) info.maxInput = entry.maxInput
  if (entry.maxOutput) info.maxOutput = entry.maxOutput
  return info
}
// A partial lookup must not erase a previous answer (including false).
export function retainCatalogInfo(c: Pick<ModelConnection, 'provider'>, info: ModelInfo, prior?: ModelInfo) {
  if (prior?.reference && (!info.reference || prior.reference.revision > info.reference.revision))
    info.reference = prior.reference
  if (!info.flex && prior?.flex && prior.flex.provider === flexProvider(c)) info.flex = prior.flex
  if (c.provider === 'google' && prior) {
    for (const field of ['maxInput', 'maxOutput'] as const)
      if (info[field] === undefined && prior[field] !== undefined) info[field] = prior[field]
    if (info.thinking === undefined && prior.thinking !== undefined) info.thinking = prior.thinking
  }
  return info
}
export function liveInfo(c: Pick<ModelConnection, 'provider'>, o: ModelOption, prior?: ModelInfo): ModelInfo {
  const info: ModelInfo = { ...o.info }
  if (c.provider === 'openrouter') info.routerOptions = o.routerOptions ?? routerOptions(o.id)
  if (validCap(o.contextSize)) {
    if (c.provider === 'google') info.maxInput = o.contextSize
    else info.contextWindow = info.contextWindow ?? o.contextSize
  }
  return retainCatalogInfo(c, info, prior)
}
type CatalogSettings = Pick<Settings, 'modelCatalog' | 'featureCatalog'>

export function catalogFlex(s: CatalogSettings, route: Route, info?: ModelInfo['flex']) {
  const provider = featureProvider(route)
  const observed = info ?? cachedModelInfo(s, route)?.flex
  if (observed && observed.provider === provider && !observed.supported) return
  const id = catalogModelId(route)
  return appliedFeatures(s.featureCatalog).flex.find((row) => row.provider === provider && row.model === id)
}

export function modelInfo(s: CatalogSettings, m: Route, option?: ModelOption): ModelInfo {
  const fixed = builtin(m)
  const cached = cachedModelInfo(s, m)
  const fresh = option && option.id === catalogModelId(m) ? liveInfo(m, option, cached) : undefined
  const observed = fresh && Object.keys(fresh).length ? fresh : cached
  const info = { ...fixed, ...observed }
  // Fetching token limits alone does not change the date of the bundled price.
  if (fixed.rates && !observed?.rates) info.checkedAt = fixed.checkedAt
  const flex = info.flex
  if (flex && flex.provider === flexProvider(m)) {
    info.flex = currentFlex(flex)
    if (info.flex.standard) {
      info.rates = info.flex.standard
      info.checkedAt = info.flex.checkedAt
    }
  } else delete info.flex
  const row = info.reference
  if (m.provider === 'openrouter' && featureProvider(m)) {
    // The authenticated listing and endpoint quotes take precedence, including
    // zero, partial, variable or explicitly unavailable prices.
    const router =
      row && row.revision >= bundledReference.revision ? row : routerReference(bundledReference, m.model)
    if (!router) return info
    info.contextWindow ??= router.contextWindow
    info.maxOutput ??= router.maxOutput
    if (!info.rates && router.rates) {
      info.rates = router.rates
      info.checkedAt = router.asOf
    }
    if (!info.flex && catalogFlex(s, m))
      info.flex = {
        provider: 'openrouter',
        supported: true,
        rates: router.flexRates,
        checkedAt: router.asOf,
        validUntil: router.flexValidUntil,
      }
    return info
  }
  if (row && row.revision >= bundledReference.revision && referenceProvider(m)) {
    const { rates, flexRates } = currentPrices(row)
    // Prefer newer direct quotes. Older verified prices must not mask a catalog update.
    if (rates && (!info.flex?.standard || info.flex.checkedAt <= row.asOf)) {
      info.rates = rates
      info.checkedAt = row.asOf
    }
    const target = flexTarget(m, info.flex) ?? (flexRates && catalogFlex(s, m, info.flex))
    if (target && flexRates && (!info.flex?.rates || info.flex.checkedAt <= row.asOf))
      info.flex = {
        provider: target.provider,
        supported: true,
        rates: flexRates,
        standard: info.rates,
        checkedAt: row.asOf,
      }
  }
  // A catalog can report the maximum across long-decode segments. Echo streams one segment.
  if ((m.provider === 'google' || m.provider === 'vertex') && fixed.maxOutput)
    info.maxOutput = Math.min(fixed.maxOutput, info.maxOutput ?? Infinity)
  return info
}
export function cacheModels(s: Settings, catalogs: Record<string, { options: ModelOption[] }>) {
  const entries: CatalogEntry[] = []
  const grants = new Set(appliedFeatures(s.featureCatalog).flex.map((row) => row.provider + ':' + row.model))
  const validId = (id: string) => id && id.length <= 200 && id === id.trim()
  const dated = new Date().toISOString().slice(0, 10)
  for (const c of s.connections ?? []) {
    const provider = featureProvider(c)
    const previous = new Map<string, CatalogEntry>()
    for (const entry of s.modelCatalog ?? []) {
      if (entry.connectionId !== c.id || !validId(entry.model)) continue
      const id = catalogModelId({ provider: c.provider, model: entry.model })
      if (!previous.has(id)) previous.set(id, entry)
    }
    const seen = new Set<string>()
    for (const o of catalogs[c.id]?.options ?? []) {
      if (seen.has(o.id) || !validId(o.id)) continue
      const info = liveInfo(c, o, previous.get(o.id)?.info)
      // A listed model may have a verified feature before its first quote.
      if (!Object.keys(info).length && !grants.has(provider + ':' + o.id)) continue
      entries.push({ connectionId: c.id, model: o.id, info: { ...info, checkedAt: dated } })
      seen.add(o.id)
      previous.delete(o.id)
    }
    for (const old of previous.values()) entries.push(old)
  }
  const selectedRoutes = [matchesCatalogEntry(s.chat), matchesCatalogEntry(s.memory)]
  const selected = (e: CatalogEntry) => Number(selectedRoutes.some((matches) => matches(e)))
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
export function usd(value?: number, translate = defaultMessage) {
  if (value === undefined || !Number.isFinite(value)) return translate('common.unknown')
  if (value > 0 && value < 1e-8) return translate('usage.belowMinimumUsd')
  return '$' + value.toLocaleString('en-US', { maximumFractionDigits: 8 })
}
export function priceLabel(r: Rates | undefined, format = usd, translate = defaultMessage) {
  return (
    translate('usage.inputPricePrefix') +
    format(r?.input) +
    translate('usage.outputPriceSeparator') +
    format(r?.output) +
    translate('usage.perMillionSuffix') +
    (r?.request ? translate('usage.perRequestSeparator') + format(r.request) : '') +
    (r?.variable ? translate('usage.conditionalRatesSuffix') : '')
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
