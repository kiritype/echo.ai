import type { ReasoningEffort } from './reasoning.ts'
import type { RouterReasoning } from './openRouterReasoning.ts'

export type Provider =
  'lmstudio' | 'strata' | 'openrouter' | 'vertex' | 'openai' | 'google' | 'anthropic' | 'custom'

export type ModelConfig = {
  connectionId?: string
  provider: Provider
  baseUrl: string
  model: string
  apiKey: string
  temperature: number
  maxTokens: number
  disableReasoning?: boolean
  reasoningEffort?: ReasoningEffort
  routerReasoning?: RouterReasoning | number
}

export type Turn = { role: 'user' | 'assistant'; content: string }
