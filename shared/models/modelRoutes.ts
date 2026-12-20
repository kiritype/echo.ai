import { providers, type ModelConfig, type ModelConnection, type Settings } from '../types.ts'

export type Role = 'chat' | 'memory'
export type ConnectedSettings = Settings & { connections: ModelConnection[] }

export const googleStudioUrl = 'https://generativelanguage.googleapis.com/v1beta'

// The old Google Gemini editor allowed custom URLs. Never reuse a saved key at a different origin.
export function needsStudioReset({ provider, baseUrl }: Pick<ModelConfig, 'provider' | 'baseUrl'>) {
  return provider === 'google' && !!baseUrl && baseUrl.replace(/\/+$/, '') !== googleStudioUrl
}

export function runsLocally(config: Pick<ModelConfig, 'baseUrl' | 'provider'>) {
  if (config.provider === 'google' || config.provider === 'vertex' || config.provider === 'openrouter')
    return false
  if (!config.baseUrl) return config.provider === 'lmstudio' || config.provider === 'strata'
  try {
    return ['localhost', '127.0.0.1', '[::1]'].includes(new URL(config.baseUrl).hostname)
  } catch {
    return false
  }
}

// A paired phone may edit a server that needs no authentication without managing any PC credentials.
export function mobileKeylessConnection(
  connection: Pick<ModelConnection, 'provider' | 'apiKey' | 'requiresKey'>,
) {
  return (
    !connection.apiKey &&
    !connection.requiresKey &&
    ['lmstudio', 'strata', 'custom'].includes(connection.provider)
  )
}

export const activeModel = (s: Settings, role: Role) => (role === 'memory' && s.separate ? s.memory : s.chat)

// An approval is for the displayed model and destination of each external role.
// It includes no key, conversation content or profile data.
export function consentScope(s: Settings) {
  const routes = (['chat', 'memory'] as const).flatMap((role) => {
    const cfg = activeModel(s, role)
    if (runsLocally(cfg) || !cfg.model.trim()) return []
    const route = [role, cfg.connectionId, cfg.provider, cfg.baseUrl.trim(), cfg.model.trim()]
    // v2 covered summaries. A chat provider now also receives pinned original pairs.
    if (role === 'chat') route.push('recall-v3')
    return [route]
  })
  return routes.length ? JSON.stringify(routes) : ''
}

// Existing installations have one credential per slot. Never merge masked keys:
// two slots at the same service may belong to different accounts.
export function connectedSettings(settings: Settings): ConnectedSettings {
  if (settings.connections?.length) return { ...settings, connections: settings.connections }
  const { chat, memory } = settings
  const same =
    chat.provider === memory.provider && chat.baseUrl === memory.baseUrl && !chat.apiKey && !memory.apiKey
  const connection = (config: ModelConfig, id: string, name: string): ModelConnection => ({
    id,
    name,
    provider: config.provider,
    apiKey: config.apiKey,
    baseUrl: config.baseUrl,
  })
  const connections = [connection(chat, 'legacy-chat', providers[chat.provider])]
  if (!same) connections.push(connection(memory, 'legacy-memory', providers[memory.provider] + ' · 기억'))
  return {
    ...settings,
    connections,
    chat: { ...chat, connectionId: connections[0].id },
    memory: { ...memory, connectionId: (connections[1] ?? connections[0]).id },
  }
}

export function assign(config: ModelConfig, connection: ModelConnection): ModelConfig {
  const changed =
    connection.id !== config.connectionId ||
    config.provider !== connection.provider ||
    connection.baseUrl !== config.baseUrl
  return {
    ...config,
    connectionId: connection.id,
    provider: connection.provider,
    baseUrl: connection.baseUrl,
    apiKey: connection.apiKey,
    ...(changed
      ? { model: '', disableReasoning: false, routerReasoning: undefined, reasoningEffort: undefined }
      : {}),
  }
}
