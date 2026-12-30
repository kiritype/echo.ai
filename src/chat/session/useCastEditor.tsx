import { useState } from 'react'
import { BookUser, Users } from 'lucide-react'
import type { Bot, Card, Prefs, Room } from '../../../shared/types.ts'
import { toggleCast } from '../../../shared/characters/cast.ts'
import { t } from '../../i18n/index.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { RoomActorDialog } from '../../vault/characters/ActorPicker.tsx'
import { CharacterExclusions } from '../messages/CharacterExclusions.tsx'
import { PeopleManager, type PeopleEntry, type PeopleState } from '../messages/PeopleManager.tsx'
import { mergeGuests, saveRoomEdit } from '../roomDraft.ts'
import type { RoomEdits } from '../useRoomEdits.ts'
import { RoomCast } from './RoomCast.tsx'

type Props = {
  edits: RoomEdits
  bot: Card
  combined: Bot
  toolsLocked: boolean
  remote?: boolean
  editCast: () => void
  editPersona: () => void
  openGraph: () => void
}

// The editor presents the combined cast but only persists guests and room
// exclusions. Editing the original work remains an explicit navigation.
export function useCastEditor({
  edits,
  bot,
  combined,
  toolsLocked,
  remote,
  editCast,
  editPersona,
  openGraph,
}: Props) {
  const { room, change, path, update, refreshRoom } = edits
  const { prefs } = room
  const savingCast = edits.writing === 'cast'
  const [pendingCast, setPendingCast] = useState<string[]>()
  const [castError, setCastError] = useState('')
  const [peopleState, setPeopleState] = useState<PeopleState>('clean')
  const [people, showPeople] = useState<PeopleEntry>()
  const [actorDialog, showActor] = useState<{ guestId?: string }>()
  const visibleCast = combined.characters.filter((person) => person.enabled !== false)
  const off = new Set(pendingCast ?? prefs.disabledCharacterIds)
  const onCount = visibleCast.filter((person) => !off.has(person.id)).length

  async function saveGuests(next: Bot, original: Prefs) {
    if (toolsLocked) throw Error(t('chat.waitForTask'))
    const people = new Set(bot.characters.map((c) => c.id))
    const images = new Set(bot.images.map((image) => image.id))
    const patch = {
      guestCharacters: next.characters.filter((c) => !people.has(c.id)),
      guestImages: next.images.filter((image) => !images.has(image.id)),
    }
    setCastError('')
    await edits.write('cast', async () => {
      const rebase = (fresh: Room) => mergeGuests(original, patch, fresh.prefs)
      const current = rebase(room)
      if (current.conflict) throw Error(t('chat.personChanged'))
      await saveRoomEdit(
        room,
        current,
        (target, { guestCharacters, guestImages }) =>
          update('guests', { guestCharacters, guestImages, baseUpdated: target.updated }),
        rebase,
        refreshRoom,
      )
    })
  }

  async function togglePeople(ids: string[], enabled: boolean) {
    if (toolsLocked) return
    setCastError('')
    setPendingCast(toggleCast(combined.characters, prefs.disabledCharacterIds, ids, enabled))
    try {
      await edits.write('cast', () =>
        saveRoomEdit(
          room,
          { ids, enabled },
          async (target) => {
            const { updated, disabledCharacterIds } = await request<{
              updated: number
              disabledCharacterIds: string[]
            }>(path + '/cast', { ids, enabled, baseUpdated: target.updated })
            change({ ...target, updated, prefs: { ...target.prefs, disabledCharacterIds } }, 'prefs')
          },
          (fresh) => ({
            ids,
            enabled,
            conflict: ids.some(
              (id) =>
                !!fresh.prefs.disabledCharacterIds?.includes(id) !==
                !!prefs.disabledCharacterIds?.includes(id),
            ),
          }),
          refreshRoom,
        ),
      )
    } catch (e) {
      setCastError(errorText(e))
    } finally {
      setPendingCast(undefined)
    }
  }
  const inspectPerson = (subject?: string) => showPeople({ subject })
  const castPanel = (
    <>
      <div className="room-actors">
        <button className="secondary" type="button" disabled={toolsLocked} onClick={() => inspectPerson()}>
          <Users size={15} />
          {t('chat.showAllPeople')}
        </button>
        <button className="secondary" type="button" disabled={toolsLocked} onClick={() => showActor({})}>
          <BookUser size={15} />
          {t('library.addFromVault')}
        </button>
        <CharacterExclusions
          room={room}
          change={change}
          saving={peopleState === 'busy'}
          setSaving={(saving) => setPeopleState(saving ? 'busy' : 'clean')}
          disabled={toolsLocked}
        />
      </div>
      <RoomCast
        botId={room.botId}
        inspect={inspectPerson}
        characters={combined.characters}
        lore={combined.lore}
        userName={prefs.userName}
        guests={prefs.guestCharacters}
        disabledIds={pendingCast ?? prefs.disabledCharacterIds}
        locked={toolsLocked}
        saving={savingCast}
        error={castError}
        edit={editCast}
        toggle={togglePeople}
      />
    </>
  )

  const dialogs = (
    <>
      {people && (
        <PeopleManager
          key={room.id}
          entry={people}
          room={room}
          bot={combined}
          remote={!!remote}
          locked={toolsLocked}
          refreshRoom={refreshRoom}
          onState={setPeopleState}
          toggle={togglePeople}
          castError={castError}
          editWork={editCast}
          editGuest={(id) => showActor({ guestId: id })}
          saveGuests={saveGuests}
          addGuest={() => showActor({})}
          editPersona={editPersona}
          openGraph={openGraph}
          change={change}
          close={() => showPeople(undefined)}
        />
      )}
      {actorDialog && (
        <RoomActorDialog
          bot={bot}
          room={room}
          guestId={actorDialog.guestId}
          close={() => showActor(undefined)}
          locked={toolsLocked}
          save={saveGuests}
        />
      )}
    </>
  )
  return {
    state: peopleState,
    header: { onCount, total: visibleCast.length, open: () => inspectPerson() },
    panel: castPanel,
    dialogs,
  }
}
