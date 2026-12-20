import type { ModelInfo, Rates } from '../types.ts'
export type RouterListing = {
  context_length?: number
  top_provider?: { context_length?: number; max_completion_tokens?: number }
  pricing?: {
    prompt?: string
    completion?: string
    request?: string
    input_cache_read?: string
    input_cache_write?: string
    internal_reasoning?: string
    overrides?: unknown[]
  }
}
export const validCap = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n > 0
// Convert token prices to USD per million. Negative sentinels mean unknown or dynamic pricing.
export function routerInfo(row: RouterListing): ModelInfo {
  const info: ModelInfo = {}
  const caps = [row.context_length, row.top_provider?.context_length].filter(validCap)
  if (caps.length) info.contextWindow = Math.min(...caps)
  const output = row.top_provider?.max_completion_tokens
  if (validCap(output)) info.maxOutput = output
  const p = row.pricing
  if (p) {
    const rates: Rates = {}
    const fields = {
      input: p.prompt,
      output: p.completion,
      cacheRead: p.input_cache_read,
      cacheWrite: p.input_cache_write,
      reasoning: p.internal_reasoning,
      request: p.request,
    }
    for (const [key, raw] of Object.entries(fields)) {
      if (typeof raw !== 'string' || !/^\d+(?:\.\d+)?(?:e-?\d+)?$/i.test(raw)) continue
      const n = Number(raw) * (key === 'request' ? 1 : 1_000_000)
      if (Number.isFinite(n) && n <= 1e12) rates[key as keyof typeof fields] = Number(n.toPrecision(14))
    }
    if (Array.isArray(p.overrides) && p.overrides.length) rates.variable = true
    if (Object.keys(rates).length) info.rates = rates
  }
  return info
}
