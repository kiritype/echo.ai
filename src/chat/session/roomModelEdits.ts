import type { Prefs, Settings } from '../../../shared/types.ts'
import { sameValue } from '../../../shared/sameValue.ts'
import { needKey } from '../../../shared/models/modelChoices.ts'
import { requestBudget } from '../../../shared/models/modelCatalog.ts'
import { connectedSettings, consentScope } from '../../../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomModelsValid } from '../../../shared/models/roomModels.ts'
import type { MessageKey } from '../../i18n/index.ts'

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
