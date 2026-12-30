import { useState } from 'react'
import type { MemorySnapshot, TurnRecallMode } from '../../../shared/types.ts'
import { setOnceRecall, useOnceRecall } from '../../app/jobs.tsx'
import { t } from '../../i18n/index.ts'
import { mergeMemory, saveRoomEdit } from '../roomDraft.ts'
import type { RoomEdits } from '../useRoomEdits.ts'

type MemoryView = 'memory' | 'relations'

export function useRoomMemory(edits: RoomEdits, toolsLocked: boolean) {
  const { room, update, refreshRoom } = edits
  const [view, open] = useState<MemoryView>()
  const [state, setState] = useState<'clean' | 'dirty' | 'busy'>('clean')
  const once = useOnceRecall(room)
  const chooseOnce = (ids: string[]) => setOnceRecall(room, ids)

  function close() {
    if (edits.writing === 'recall' || state === 'busy') return
    if (state === 'dirty' && !confirm(t('memory.confirmDiscard'))) return
    open(undefined)
  }

  async function updateTurnRecall(answerId: string, mode: TurnRecallMode | 'auto') {
    if (toolsLocked) throw Error(t('chat.waitForTask'))
    await edits.write('recall', async () => {
      await saveRoomEdit(
        room,
        { answerId, mode },
        (target) => update('turn-recall', { answerId, mode, baseUpdated: target.updated }),
        (fresh) => ({
          answerId,
          mode,
          conflict: fresh.turnRecall?.[answerId] !== room.turnRecall?.[answerId],
        }),
        refreshRoom,
      )
      if (once.ids.includes(answerId)) chooseOnce(once.ids.filter((id) => id !== answerId))
    })
  }

  async function saveMemory(snapshot: MemorySnapshot, restore = false) {
    await saveRoomEdit(
      room,
      snapshot,
      (target, { memory, processed }) => update('memory', { memory, processed, baseUpdated: target.updated }),
      (fresh) => mergeMemory(room, snapshot, fresh, restore),
      refreshRoom,
    )
  }

  return { view, open, close, state, setState, saveMemory, once, chooseOnce, updateTurnRecall }
}
