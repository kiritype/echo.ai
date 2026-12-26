import type { ModelConfig, ModelInfo, ModelRef, Rates } from '../types.ts'
import { bundledReference, currentPrices } from './reference.ts'
import { googleModelId } from './google.ts'

export type RequestedTier = 'standard' | 'flex'
export type ServiceTier = RequestedTier | 'priority' | 'other'
export type FlexTarget = ModelRef & { provider: 'google' | 'openrouter' | 'openai' }
export type FlexInfo = {
  provider: FlexTarget['provider']
  checkedAt: string
  supported: boolean
  rates?: Rates
  standard?: Rates
  validUntil?: string
  nextRates?: Rates
  nextStandard?: Rates
}
type Route = Pick<ModelConfig, 'provider' | 'connectionId' | 'model'> & { baseUrl?: string }

// Offline fallback for existing rooms and connections without a lookup.
// A verified negative from the provider takes precedence over this list.
// https://aistudio.google.com/docs/flex-inference#supported-models
const geminiFlex = new Set(
  Object.entries(bundledReference.google)
    .filter(([, row]) => row.flexRates)
    .map(([id]) => id),
)
const routerFlex = new Set(['google/gemini-4-carbon', 'google/gemini-3.8-flash'])

export function flexProvider(route: Pick<Route, 'provider' | 'baseUrl'>) {
  const { provider, baseUrl } = route
  if (provider === 'google' || provider === 'openrouter') return provider
  if (
    provider === 'openai' &&
    (!baseUrl || baseUrl.trim().replace(/\/+$/, '') === 'https://api.openai.com/v1')
  )
    return provider
}

export function flexTarget(route: Route, info?: FlexInfo): FlexTarget | undefined {
  const { model, connectionId } = route
  const provider = flexProvider(route)
  if (!provider) return
  if (info?.provider === provider)
    return info.supported ? { provider, model, connectionId: connectionId ?? 'legacy-chat' } : undefined
  if (
    (provider === 'google' && geminiFlex.has(googleModelId(model))) ||
    (provider === 'openrouter' && routerFlex.has(model))
  )
    return { provider, model, connectionId: connectionId ?? 'legacy-chat' }
}

function matches(route: Route, preference?: FlexTarget) {
  return (
    !!preference &&
    route.provider === preference.provider &&
    route.model === preference.model &&
    (route.connectionId ?? 'legacy-chat') === preference.connectionId
  )
}

export function flexUnavailable(route: Route, preference?: FlexTarget, info?: FlexInfo) {
  return matches(route, preference) && !flexTarget(route, info)
}

export function roomTier(route: Route, preference?: FlexTarget, info?: FlexInfo): RequestedTier {
  return matches(route, preference) && flexTarget(route, info) ? 'flex' : 'standard'
}

export function currentFlex(info: FlexInfo, at = Date.now()): FlexInfo {
  if (!info.validUntil || new Date(at).toISOString().slice(0, 10) <= info.validUntil) return info
  return { ...info, rates: info.nextRates, standard: info.nextStandard }
}

export function flexQuote(route: Route, info: ModelInfo) {
  if (!flexTarget(route, info.flex)) return
  return {
    rates: tierRates(route, info.rates, 'flex', Date.now(), info.flex),
    checkedAt: info.flex?.provider === route.provider ? info.flex.checkedAt : undefined,
  }
}

// Standard Gemini 3.6 and 3.8 Flash rates in USD per million tokens, with the
// introductory rate through December 31. Receipts store their own snapshot.
// https://aistudio.google.com/docs/pricing#gemini-3.8-flash
export function flashRates(
  at = Date.now(),
  model: 'gemini-3.8-flash' | 'gemini-3.6-flash' = 'gemini-3.8-flash',
): Rates {
  return currentPrices(bundledReference.google[model], at).rates!
}

export function tierRates(
  route: Route,
  standard: Rates | undefined,
  tier: ServiceTier,
  at = Date.now(),
  info?: FlexInfo,
): Rates | undefined {
  if (tier === 'standard') return standard
  if (tier !== 'flex' || !flexTarget(route, info)) return
  if (info?.provider === route.provider) {
    const rates = currentFlex(info, at).rates
    if (
      route.provider === 'google' &&
      rates?.input !== undefined &&
      rates.cacheWrite === undefined &&
      standard?.cacheWrite !== undefined &&
      standard.input &&
      standard.cacheWrite === standard.input * 1.25
    )
      return { ...rates, cacheWrite: rates.input * 1.25 }
    return rates
  }
  if (route.provider === 'openrouter') {
    // The default router price is a blend, not the price of the Flex endpoint.
    // A reported charge still takes precedence over this estimate.
    const price =
      route.model === 'google/gemini-4-carbon'
        ? { input: 2, output: 10, cacheRead: 0.1 }
        : at < Date.UTC(2027, 0, 1)
          ? { input: 0.375, output: 1.875, cacheRead: 0.0375 }
          : undefined
    return price && { ...price, cacheWrite: price.cacheRead, reasoning: price.output }
  }
  if (!standard) return
  // Some published cache reads do not receive the 50% generation discount.
  if (route.provider === 'google') {
    const row = bundledReference.google[googleModelId(route.model)]
    const matches = (rates?: Rates) =>
      rates &&
      rates.input === standard.input &&
      rates.output === standard.output &&
      rates.cacheRead === standard.cacheRead &&
      rates.variable === standard.variable
    const price = matches(row?.nextRates)
      ? row.nextFlexRates
      : matches(row?.rates)
        ? row.flexRates
        : undefined
    if (price && standard.cacheWrite === undefined) return price
  }
  if (standard.variable) return
  const rates = { ...standard }
  for (const key of ['input', 'output', 'cacheRead', 'cacheWrite', 'reasoning'] as const) {
    const rate = standard[key]
    if (rate !== undefined) rates[key] = rate / 2
  }
  return rates
}
