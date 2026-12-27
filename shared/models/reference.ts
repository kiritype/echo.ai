import bundled from '../../model-catalog.json' with { type: 'json' }
import type { ModelConfig, Rates } from '../types.ts'
import type { ReasoningEffort } from './reasoning.ts'
import { googleStudioUrl } from './modelRoutes.ts'
import { vertexTarget } from './vertexTarget.ts'

export type ReferenceStatus = {
  source: 'remote' | 'saved' | 'builtin'
  revision: number
  asOf: string
}
export type SearchPrice = { billing: 'query' | 'request'; unitUsd: number }
export type ModelReference = {
  revision: number
  asOf: string
  levels?: ReasoningEffort[]
  searchChat?: false | SearchPrice
  rates?: Rates
  flexRates?: Rates
  validUntil?: string
  nextRates?: Rates
  nextFlexRates?: Rates
}
type Entry = Partial<Omit<ModelReference, 'revision'>> & {
  maxInput?: number
  maxOutput?: number
  contextWindow?: number
}
type Provider = 'google' | 'openai' | 'anthropic' | 'vertex' | 'vertexRegional'
type Reference = Record<Provider, Record<string, Entry>> & {
  revision: number
  asOf: string
  googleAliases: Record<string, string>
}
// The offline catalog check and the server validate this JSON against referenceSchema.
export const bundledReference = bundled as Reference

// Custom endpoints and local connections never trigger a public lookup.
export function referenceProvider({
  provider,
  baseUrl = '',
}: Pick<ModelConfig, 'provider' | 'baseUrl'>): Provider | undefined {
  const url = baseUrl.trim().replace(/\/+$/, '')
  if (provider === 'google' && (!url || url === googleStudioUrl)) return provider
  if (provider === 'openai' && (!url || url === 'https://api.openai.com/v1')) return provider
  if (provider === 'anthropic' && (!url || url === 'https://api.anthropic.com/v1')) return provider
  if (provider === 'vertex') {
    const target = vertexTarget(url)
    if (target) return target.location === 'global' ? 'vertex' : 'vertexRegional'
  }
}

export function referenceEntry(doc: Reference, provider: Provider, model: string): Entry | undefined {
  let id = model.trim()
  const models = doc[provider]
  if (provider === 'google') {
    id = id.replace(/^models\//, '')
    if (Object.hasOwn(doc.googleAliases, id)) id = doc.googleAliases[id]
  } else if (provider === 'vertex' || provider === 'vertexRegional') {
    id = id.replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '')
  } else if (provider === 'openai' && !Object.hasOwn(models, id)) {
    id = id.replace(/-\d{4}-\d{2}-\d{2}$/, '')
  }
  const entry = Object.hasOwn(models, id) ? models[id] : undefined
  // Regional Vertex has a separate price sheet. An explicit false overrides global search.
  if (provider === 'vertexRegional' && Object.hasOwn(doc.vertex, id)) {
    const { levels, searchChat } = doc.vertex[id]
    return {
      ...(levels && { levels }),
      ...(searchChat !== undefined && { searchChat }),
      ...entry,
    }
  }
  return entry
}

export function currentPrices(entry: Entry, at = Date.now()) {
  if (entry.validUntil && new Date(at).toISOString().slice(0, 10) > entry.validUntil)
    return { rates: entry.nextRates, flexRates: entry.nextFlexRates }
  return { rates: entry.rates, flexRates: entry.flexRates }
}
