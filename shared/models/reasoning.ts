import type { ModelConfig } from './config.ts'
import { bundledReference, referenceEntry } from './reference.ts'
import { cachedModelInfo } from './modelCatalog.ts'
import { routerOptions, routerSettings, type RouterReasoning } from './openRouterReasoning.ts'
import type { ModelInfo, Prefs, Settings } from '../types.ts'

export const effortLevels = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const
export type ReasoningEffort = (typeof effortLevels)[number]
export type RoomLevel = Exclude<RouterReasoning, 'provider'>
type Route = Pick<ModelConfig, 'provider' | 'model'>
type Thinking = Pick<ModelInfo, 'thinking' | 'reference'>

// API capabilities take precedence. An explicit empty list withdraws all manual levels.
export function modelEffortLevels({ provider, model }: Route, info?: Thinking): readonly ReasoningEffort[] {
  if (provider === 'google' && info?.thinking === false) return []
  if (provider !== 'google' && provider !== 'vertex' && provider !== 'openai') return []
  const remote = info?.reference
  if (remote && remote.revision >= bundledReference.revision && remote.levels) return remote.levels
  return referenceEntry(bundledReference, provider, model)?.levels ?? []
}

export function supportsEffort(route: Route, level?: ReasoningEffort, info?: Thinking) {
  const levels = modelEffortLevels(route, info)
  return level === undefined ? levels.length > 0 : levels.includes(level)
}

// Use only the options advertised by this connection, or Echo's known OpenRouter defaults.
export function roomLevels(s: Settings): readonly RoomLevel[] {
  const { chat } = s
  if (!chat.model) return []
  const cached = cachedModelInfo(s, chat)
  if (chat.provider !== 'openrouter') return modelEffortLevels(chat, cached)
  const supported = cached?.routerOptions ?? routerOptions(chat.model)
  return routerSettings.filter(
    (level): level is RoomLevel => level !== 'provider' && supported.includes(level),
  )
}

// A saved preference is dormant on a different route or after a capability change.
export function roomReasoning(s: Settings, choice: Prefs['reasoning']) {
  if (
    !choice ||
    choice.connectionId !== (s.chat.connectionId ?? 'legacy-chat') ||
    choice.model !== s.chat.model ||
    choice.provider !== s.chat.provider ||
    !roomLevels(s).includes(choice.level)
  )
    return
  if (choice.provider === 'openrouter') return { routerReasoning: choice.level }
  const reasoningEffort = effortLevels.find((level) => level === choice.level)
  if (reasoningEffort) return { reasoningEffort }
}
