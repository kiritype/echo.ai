import type { Prefs } from '../../shared/types.ts'
import { t } from '../i18n/index.ts'

// Only the composer button and its preview opt in. Enter, widgets and
// regeneration keep their original input even when the composer is empty.
export function continueText(prefs: Pick<Prefs, 'continuePrompt'>) {
  return prefs.continuePrompt?.trim() || t('chat.defaultContinuePrompt')
}
