import { useRef, useState } from 'react'
import type { ReadingRoom } from '../../shared/chat/transcriptPage.ts'
import type { Prefs, Room } from '../../shared/types.ts'
import { t } from '../i18n/index.ts'
import { request } from '../shared/api/api.ts'
import { mergeSession, saveRoomEdit } from './roomDraft.ts'

type DirectEdit = 'cast' | 'recall'
export type RoomEdits = ReturnType<typeof useRoomEdits>

// Updates always target the saved room. A preview is only a rendering and
// generation choice, never the base snapshot for an unrelated edit.
export function useRoomEdits(room: ReadingRoom, change: (room: Room, localUpdate?: 'prefs') => void) {
  const path = 'rooms/' + room.id
  const [writing, setWriting] = useState<DirectEdit>()
  const pending = useRef(false)

  // Character toggles, guests and recall rules save immediately without a
  // draft footer. They share one lock even before the next render.
  async function write(kind: DirectEdit, operation: () => Promise<void>) {
    if (pending.current) throw Error(t('chat.waitForTask'))
    pending.current = true
    setWriting(kind)
    try {
      await operation()
    } finally {
      pending.current = false
      setWriting(undefined)
    }
  }

  async function update(endpoint: string, body: unknown) {
    change(await request<Room>(path + '/' + endpoint, body))
  }
  async function refreshRoom() {
    const fresh = await request<Room>(path)
    change(fresh)
    return fresh
  }
  async function savePrefs(prefs: Prefs, title: string, baseUpdated: number) {
    if (baseUpdated !== room.updated) throw Error(t('chat.settingsChanged'))
    const draft = { prefs, title }
    await saveRoomEdit(
      room,
      draft,
      async (target, next) => {
        const { guestImages, guestCharacters, disabledCharacterIds, ...editable } = next.prefs
        const scope = target === room && room.partial ? '' : '&chunks=all'
        const changes = await request<
          Pick<Room, 'prefs' | 'title' | 'updated' | 'chunks' | 'variableHistory'>
        >(path + '/prefs?view=changes' + scope, {
          prefs: editable,
          title: next.title,
          baseUpdated: target.updated,
        })
        change({ ...target, ...changes }, 'prefs')
      },
      (fresh) => mergeSession(room, draft, fresh),
      refreshRoom,
    )
  }

  return { room, path, change, update, refreshRoom, savePrefs, writing, write }
}
