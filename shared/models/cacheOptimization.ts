import { labEnabled } from '../../labs/registry.ts'
import type { ModelConfig, ModelRef, Prefs, Settings } from '../types.ts'
import { catalogModelId } from './modelCatalog.ts'
import { appliedFeatures, type FeatureCatalog } from './reference.ts'
import { searchChatEnabled } from './searchChat.ts'
import { vertexTarget } from './vertexTarget.ts'

export type CacheOptimization = ModelRef & {
  provider: 'vertex'
  baseUrl: string
  mode: 'interactions'
}

// Only a catalog entry can extend this adapter to another compatible model.
// The catalog cannot select a URL or opt a room into the experiment.
export function interactionsSupport(chat: ModelConfig, catalog?: FeatureCatalog) {
  if (chat.provider !== 'vertex' || vertexTarget(chat.baseUrl)?.location !== 'global') return
  const id = catalogModelId(chat)
  return appliedFeatures(catalog).cacheOptimization.some((row) => row.model === id)
}

export function cacheOptimizationOption(settings: Settings): CacheOptimization | undefined {
  if (
    !labEnabled(settings, 'cacheOptimization') ||
    !interactionsSupport(settings.chat, settings.featureCatalog)
  )
    return
  const { connectionId, baseUrl, model } = settings.chat
  return {
    provider: 'vertex',
    connectionId: connectionId ?? 'legacy-chat',
    baseUrl,
    model,
    mode: 'interactions',
  }
}

export function cacheOptimizationActive(settings: Settings, prefs: Prefs) {
  const saved = prefs.cacheOptimization
  const allowed = saved && cacheOptimizationOption(settings)
  return !!(
    saved &&
    allowed &&
    saved.mode === allowed.mode &&
    saved.provider === allowed.provider &&
    saved.model === allowed.model &&
    saved.connectionId === allowed.connectionId &&
    saved.baseUrl === allowed.baseUrl &&
    !searchChatEnabled(settings, prefs)
  )
}
