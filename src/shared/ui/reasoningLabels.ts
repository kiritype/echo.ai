import { t } from '../../i18n/index.ts'
import { modelEffortLevels } from '../../../shared/models/reasoning.ts'
import type { ModelConfig, ModelInfo } from '../../../shared/types.ts'

export const reasoningLabels = {
  get provider() {
    return t('common.providerDefault')
  },
  get minimal() {
    return t('common.minimal')
  },
  get low() {
    return t('common.low')
  },
  get medium() {
    return t('common.medium')
  },
  get high() {
    return t('common.high')
  },
  get xhigh() {
    return t('common.veryHigh')
  },
  get max() {
    return t('common.maximum')
  },
  get off() {
    return t('common.turnOff')
  },
}

export function googleThinkingLabel(
  route: Pick<ModelConfig, 'model' | 'provider'>,
  info: Pick<ModelInfo, 'thinking' | 'reference'>,
) {
  if (route.provider !== 'google' || !route.model) return
  if (info.thinking === false) return t('common.reasoningUnsupported')
  const count = modelEffortLevels(route, info).length
  if (info.thinking)
    return count
      ? t('common.reasoningSupportedPrefix') + count + t('common.levelCountSuffix')
      : t('common.providerReasoningDefault')
  return count
    ? t('common.reasoningPrefix') + count + t('common.modelIdLevelsSuffix')
    : t('common.reasoningUnknown')
}
