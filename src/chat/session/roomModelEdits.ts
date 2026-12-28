import type { ModelConnection, Prefs, Settings } from '../../../shared/types.ts'
import { sameValue } from '../../../shared/sameValue.ts'
import { modelRef, needKey, uniqueChoices } from '../../../shared/models/modelChoices.ts'
import { publicModels, requestBudget } from '../../../shared/models/modelCatalog.ts'
import { connectedSettings, consentScope } from '../../../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomModelsValid } from '../../../shared/models/roomModels.ts'
import type { MessageKey } from '../../i18n/index.ts'

export function modelTemperature({ provider, model }: Settings['chat']) {
  return (
    provider === 'anthropic' || (provider === 'openai' && /^(?:o\d|gpt-(?:[5-9]|sol))/i.test(model.trim()))
  )
}

export function roomChoices(settings: Settings, defaults: Settings, connections: ModelConnection[]) {
  return uniqueChoices(
    connections,
    settings.modelFavorites ?? [],
    settings.recentModels ?? [],
    modelRef(settings.chat),
    modelRef(settings.memory),
    modelRef(defaults.chat),
    modelRef(defaults.memory),
    (settings.modelCatalog ?? []).map(({ connectionId, model }) => ({ connectionId, model })),
    connections.flatMap((c) => publicModels(c).map((model) => ({ connectionId: c.id, model }))),
  )
}

// Copy only the assignment and its generation defaults. The room's own output,
// temperature and model-specific overrides stay untouched. Never import consent.
export function copyRoomModels(defaults: Settings, current: Settings) {
  return defaultRoomModels({ ...defaults, externalConsent: current.externalConsent })
}

export function roomModelIssue(settings: Settings, prefs: Prefs, saved: Prefs): MessageKey | undefined {
  if (sameValue(prefs.models, saved.models)) return
  if (!roomModelsValid(settings, prefs.models)) return 'scope.selectBoth'
  if (needKey(connectedSettings(settings))) return 'model.picker.authRequired'
  const approval = consentScope(settings)
  if (approval && approval !== settings.externalConsent) return 'scope.confirm'
  try {
    requestBudget(settings, 'chat', prefs.maxTokens, prefs.inputLimit)
    requestBudget(settings, 'memory')
  } catch {
    return 'model.assignment.exceedsLimits'
  }
  const memory = settings.separate ? settings.memory : settings.chat
  if (
    !Number.isSafeInteger(settings.memorySize) ||
    settings.memorySize < 1024 ||
    !Number.isSafeInteger(memory.maxTokens) ||
    memory.maxTokens < 128 ||
    (typeof memory.routerReasoning === 'number' && memory.routerReasoning >= memory.maxTokens)
  )
    return 'model.assignment.exceedsLimits'
}
