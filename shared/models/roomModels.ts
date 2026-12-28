import type { ModelConfig, ModelConnection, Prefs, RoomModel, RoomModels, Settings } from '../types.ts'
import { activeModel, connectedSettings, consentScope } from './modelRoutes.ts'

// A room retains the selected model's generation defaults, never a credential.
// The chat output/temperature and per-model room overrides still live in Prefs.
function snapshot(config: ModelConfig): RoomModel {
  const { connectionId, model, maxTokens, temperature, disableReasoning, reasoningEffort, routerReasoning } =
    config
  return {
    connectionId: connectionId!,
    model,
    maxTokens,
    temperature,
    ...(disableReasoning !== undefined && { disableReasoning }),
    ...(reasoningEffort !== undefined && { reasoningEffort }),
    ...(routerReasoning !== undefined && { routerReasoning }),
  }
}

type Routes = Pick<RoomModels, 'chat' | 'memory' | 'separate'>

// Older installations have no route IDs. Bind to the exact destination until
// it changes. A new connection with a recycled ID receives a new route ID.
function binding(connections: ModelConnection[], models: Routes) {
  const routes = models.separate ? [models.chat, models.memory] : [models.chat]
  return JSON.stringify(
    routes.map(({ connectionId }) => {
      const connection = connections.find((c) => c.id === connectionId)
      if (!connection) return null
      return [connection.id, connection.provider, connection.routeId ?? connection.baseUrl]
    }),
  )
}

export function defaultRoomModels(settings: Settings): RoomModels {
  const s = connectedSettings(settings)
  const routes = { chat: snapshot(s.chat), memory: snapshot(activeModel(s, 'memory')), separate: s.separate }
  // Legacy configs acquired connection IDs above. Only translate an existing,
  // exact approval for those same roles and destinations.
  const approved = settings.externalConsent && settings.externalConsent === consentScope(settings)
  return {
    ...routes,
    contextSize: s.contextSize,
    memorySize: s.memorySize,
    binding: binding(s.connections, routes),
    ...(approved && { externalConsent: consentScope(s) }),
  }
}

function bound(connections: ModelConnection[], models: RoomModels) {
  return (
    connections.some((c) => c.id === models.chat.connectionId) &&
    (!models.separate || connections.some((c) => c.id === models.memory.connectionId)) &&
    models.binding === binding(connections, models)
  )
}

export function roomModelsValid(settings: Settings, models?: RoomModels) {
  return !!(
    models?.chat.model &&
    (!models.separate || models.memory.model) &&
    bound(connectedSettings(settings).connections, models)
  )
}

export function roomSettings(settings: Settings, { models }: Pick<Prefs, 'models'>): Settings {
  if (!models) return settings
  const s = connectedSettings(settings)
  const valid = bound(s.connections, models)
  function resolve(model: RoomModel): ModelConfig {
    const c = valid && s.connections.find((c) => c.id === model.connectionId)
    if (!c) return { ...model, provider: 'lmstudio', baseUrl: '', model: '', apiKey: '' }
    return { ...model, provider: c.provider, baseUrl: c.baseUrl, apiKey: c.apiKey }
  }
  const chat = resolve(models.chat)
  const result = {
    ...s,
    chat,
    memory: models.separate ? resolve(models.memory) : chat,
    separate: models.separate,
    contextSize: models.contextSize,
    memorySize: models.memorySize,
    externalConsent: models.externalConsent,
  }
  if (!valid || result.externalConsent !== consentScope(result)) delete result.externalConsent
  return result
}
