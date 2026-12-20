import type { ModelConfig } from './config.ts'
import { routerOptions, routerSettings, type RouterReasoning } from './openRouterReasoning.ts'
import type { Prefs, Settings } from '../types.ts'

export const effortLevels = ['low', 'medium', 'high'] as const
export type ReasoningEffort = (typeof effortLevels)[number]
export type RoomLevel = Exclude<RouterReasoning, 'provider'>

// Expose just the common levels on known text models. Other APIs may require
// token budgets instead of levels, or may reject the parameter completely.
export function supportsEffort({ provider, model }: Pick<ModelConfig, 'provider' | 'model'>) {
  if (provider === 'openai') {
    const id = model.trim().replace(/-\d{4}-\d{2}-\d{2}$/, '')
    return /^(?:o1|o3(?:-mini)?|o4-mini|gpt-5(?:\.[1245])?(?:-mini|-nano)?|gpt-6(?:\.[123])?-(?:astra|sol|luna|terra))$/.test(
      id,
    )
  }
  if (provider === 'google' || provider === 'vertex') {
    const id = model.trim().replace(/^(?:publishers\/google\/models\/|google\/|models\/)/, '')
    return /^gemini-(?:3\.1-pro|3\.(?:1|5)-flash-lite|3(?:\.[5678])?-flash|4-(?:argon|carbon|hydrogen|neon))(?:-preview)?$/.test(
      id,
    )
  }
  return false
}

// Use only the options advertised by this connection, or Echo's known OpenRouter defaults.
export function roomLevels({ chat, modelCatalog }: Settings): readonly RoomLevel[] {
  if (supportsEffort(chat)) return effortLevels
  if (chat.provider !== 'openrouter' || !chat.model) return []
  const cached = modelCatalog?.find(
    (entry) => entry.connectionId === chat.connectionId && entry.model === chat.model,
  )
  const supported = cached?.info.routerOptions ?? routerOptions(chat.model)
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
