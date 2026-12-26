import { t } from '../../i18n/index.ts'
import { completedTurns, type Room } from '../../../shared/types.ts'

export function intervalLabel(interval: number) {
  if (!Number.isInteger(interval) || interval < 0 || interval > 100) return t('memory.invalidInterval')
  return interval === 0
    ? t('common.manual')
    : interval === 1
      ? t('memory.everyTurn')
      : t('memory.turnInterval', interval)
}

export function pendingTurns(room: Room, processed = room.processed) {
  return completedTurns(room.messages, room.messages.length, processed)
}

export function memoryGap(pending: number, history: number, interval: number) {
  if (pending > history) return t('memory.pendingBeyondHistory', pending - history)
  // Auto updates run after saving the answer. An interval of N can therefore
  // require up to N - 1 previous pairs before the next extraction.
  if (interval > history + 1) return t('memory.intervalBeyondHistory', interval - 1)
}
