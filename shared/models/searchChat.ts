import type { ModelConfig } from '../types.ts'
import { needsStudioReset } from './modelRoutes.ts'

// https://aistudio.google.com/docs/google-search?generate-content=true#supported-models
// Exact text model IDs only. A compatible URL or a model name alone is not enough.
const googleSearchModels = new Set([
  'gemini-4-carbon',
  'gemini-4-neon',
  'gemini-4-hydrogen',
  'gemini-helium',
  'gemini-3.8-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-3.1-flash-lite-preview',
  'gemini-3.1-pro-preview',
  'gemini-3-flash-preview',
  'gemini-2.5-flash-lite',
])

export function supportsSearchChat(route: Pick<ModelConfig, 'provider' | 'model' | 'baseUrl'>) {
  return (
    route.provider === 'google' &&
    !needsStudioReset(route) &&
    googleSearchModels.has(route.model.replace(/^models\//, ''))
  )
}

export type SearchSource = { title: string; uri: string }
export type SearchAttribution = { sources: SearchSource[]; suggestions?: string }

// No page fetches or automatic redirects. Open only validated web sources on explicit clicks.
export function sourceUrl(value: unknown): string | undefined {
  if (
    typeof value !== 'string' ||
    value.length > 8192 ||
    !/^https:\/\//i.test(value) ||
    /[\u0000-\u0020\\]/.test(value)
  )
    return
  try {
    const url = new URL(value)
    if (url.username || url.password || url.protocol !== 'https:') return
    return url.href
  } catch {
    return
  }
}
