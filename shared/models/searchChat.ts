import type { ModelConfig, ModelInfo, Prefs, Settings } from '../types.ts'
import { modelInfo } from './modelCatalog.ts'
import { bundledReference, referenceEntry, referenceProvider, type SearchPrice } from './reference.ts'

type Route = Pick<ModelConfig, 'provider' | 'model' | 'baseUrl'>
type Info = Pick<ModelInfo, 'reference'>

export const routerSearchEngines = ['auto', 'native', 'exa', 'firecrawl', 'parallel', 'perplexity'] as const
export type RouterSearchEngine = (typeof routerSearchEngines)[number]

export function isLegacyRouterSearch(route: Pick<Route, 'provider' | 'model'>) {
  return route.provider === 'openrouter' && /:online(?:$|:)/i.test(route.model.trim())
}

// The catalog controls model coverage and prices only for implemented Google tools.
export function searchChatPrice(route: Route, info?: Info): SearchPrice | undefined {
  const provider = referenceProvider(route)
  if (provider !== 'google' && provider !== 'vertex' && provider !== 'vertexRegional') return
  const row = info?.reference
  // v0.1.5 can cache the same revision via the v1 endpoint without a search field.
  const price =
    row && row.revision >= bundledReference.revision && row.searchChat !== undefined
      ? row.searchChat
      : referenceEntry(bundledReference, provider, route.model)?.searchChat
  return price || undefined
}

export function supportsSearchChat(route: Route, info?: Info) {
  if (route.provider === 'openrouter') {
    const base = route.baseUrl.trim().replace(/\/+$/, '')
    return (
      !!route.model.trim() &&
      (!base || base === 'https://openrouter.ai/api/v1') &&
      !isLegacyRouterSearch(route)
    )
  }
  return !!searchChatPrice(route, info)
}

function vertexScope(route: Pick<ModelConfig, 'connectionId' | 'baseUrl'>) {
  return {
    connectionId: route.connectionId ?? 'legacy-chat',
    baseUrl: route.baseUrl.trim().replace(/\/+$/, ''),
  }
}

export function searchChatPatch(
  route: Pick<ModelConfig, 'provider' | 'connectionId' | 'baseUrl'>,
  enabled: boolean,
  engine: RouterSearchEngine = 'auto',
): Partial<Prefs> {
  if (route.provider === 'openrouter')
    return {
      openRouterSearchChat: enabled ? { connectionId: route.connectionId ?? 'legacy-chat', engine } : false,
    }
  return route.provider === 'vertex'
    ? { vertexSearchChat: enabled ? vertexScope(route) : false }
    : { searchChat: enabled }
}

export function searchChatEnabled(
  settings: Pick<Settings, 'chat' | 'modelCatalog'>,
  prefs: Pick<Prefs, 'searchChat' | 'vertexSearchChat' | 'openRouterSearchChat'>,
  info?: Info,
) {
  const { chat } = settings
  if (chat.provider === 'openrouter') {
    const grant = prefs.openRouterSearchChat
    if (
      !grant ||
      grant.connectionId !== (chat.connectionId ?? 'legacy-chat') ||
      !routerSearchEngines.includes(grant.engine)
    )
      return false
  } else if (chat.provider === 'vertex') {
    const grant = prefs.vertexSearchChat
    const scope = vertexScope(chat)
    if (!grant || grant.connectionId !== scope.connectionId || grant.baseUrl !== scope.baseUrl) return false
  } else if (!prefs.searchChat) return false
  return supportsSearchChat(chat, info ?? modelInfo(settings, chat))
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
