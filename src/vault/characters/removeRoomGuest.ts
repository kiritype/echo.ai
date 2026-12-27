import { removeActor } from '../../../shared/characters/actors.ts'
import { characterLabels } from '../../../shared/characters/characterNames.ts'
import type { Bot, Character } from '../../../shared/types.ts'
import { t } from '../../i18n/index.ts'

// Both entry points confirm the saved identity, not unsaved edits to the name or aliases.
export function removeRoomGuest(bot: Bot, userName: string, guest: Character) {
  const label = characterLabels(bot.characters, userName).get(guest.id)
  if (!label) return
  const aliases = guest.speakerAliases?.length
    ? '\n' + t('chat.dialogueAliases') + ' · ' + guest.speakerAliases.join(', ')
    : ''
  if (!confirm(t('vault.actorPicker.confirmRemove', label, aliases))) return
  return removeActor(bot, guest.id)
}
