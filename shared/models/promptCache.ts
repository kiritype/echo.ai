import type { ModelConfig, ModelRef, Rates } from '../types.ts'
import { googleModelId } from './google.ts'

export type PromptCache = ModelRef & {
  provider: 'google' | 'anthropic' | 'openrouter'
  mode: 'no-write' | 'prefix'
}
type Route = Pick<ModelConfig, 'connectionId' | 'provider' | 'model'>

// Only expose controls with a known wire format. Automatic cache reads
// are a provider feature, independent of either preference.
export function cacheOption({ provider, model, connectionId }: Route): PromptCache | undefined {
  if (provider !== 'google' && provider !== 'anthropic' && provider !== 'openrouter') return
  const ref = { connectionId: connectionId ?? 'legacy-chat', model }
  if (
    provider === 'google' &&
    (googleModelId(model) === 'gemini-helium' ||
      /^(?:models\/)?gemini-4-(?:carbon|neon|hydrogen|argon)(?:-preview)?$/.test(model))
  )
    return { ...ref, provider, mode: 'no-write' }
  if (
    (provider === 'anthropic' && /^claude-[\w.-]+$/.test(model)) ||
    (provider === 'openrouter' && /^anthropic\/claude-[\w.-]+$/.test(model))
  )
    return { ...ref, provider, mode: 'prefix' }
}

export function roomCacheMode(route: Route, preference?: PromptCache) {
  if (!preference) return
  const allowed = cacheOption(route)
  if (
    allowed &&
    preference.connectionId === allowed.connectionId &&
    preference.model === allowed.model &&
    preference.provider === allowed.provider &&
    preference.mode === allowed.mode
  )
    return allowed.mode
}

// https://aistudio.google.com/docs/caching?generate-content=true#gemini-4-caching-pricing-changes
// Snapshot this at request time. Old receipts and intermediary rates stay intact.
export const googlePaidWritesFrom = Date.UTC(2027, 0, 12)
export function requestRates(
  route: Route,
  rates: Rates | undefined,
  preference: PromptCache | undefined,
  at: number,
) {
  if (
    at < googlePaidWritesFrom ||
    rates?.input === undefined ||
    rates.cacheWrite !== undefined ||
    cacheOption(route)?.mode !== 'no-write' ||
    roomCacheMode(route, preference) === 'no-write'
  )
    return rates
  return { ...rates, cacheWrite: rates.input * 1.25 }
}
