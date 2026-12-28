import { t } from '../../i18n/index.ts'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookUser, Check, ChevronRight, UserRound, Network } from 'lucide-react'
import type { RoomPerson } from '../../../shared/characters/people.ts'
import { characterNameKey, type Bot, type Room } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { Portrait } from '../../shared/ui/Portrait.tsx'
import { displayNames } from '../../shared/ui/CharacterLabel.tsx'
import { useLab } from '../../settings/labs/LabContext.tsx'
import { PersonRelations } from './PersonRelations.tsx'
import { PersonProfile } from './PersonProfile.tsx'
import { CharacterExclusions } from './CharacterExclusions.tsx'
import { saveRoomEdit } from '../roomDraft.ts'
import { removeRoomGuest } from '../../vault/characters/removeRoomGuest.ts'

export type PeopleState = 'clean' | 'dirty' | 'busy'
export type PeopleEntry = { subject?: string }
type Props = {
  entry: PeopleEntry
  room: Room
  bot: Bot
  remote: boolean
  locked: boolean
  castError: string
  editWork: () => void
  editPersona: () => void
  editGuest: (id: string) => void
  saveGuests: (next: Bot, original: Room['prefs']) => Promise<void>
  addGuest: () => void
  toggle: (ids: string[], enabled: boolean) => Promise<void>
  openGraph: () => void
  onState: (state: PeopleState) => void
  change: (room: Room) => void
  refreshRoom: () => Promise<Room>
  close: () => void
}
const kinds = {
  persona: 'common.persona',
  cast: 'chat.storyPeople',
  guest: 'chat.roomOnly',
  npc: 'chat.discoveredPeople',
} as const
const tabs = [
  { key: 'info', label: 'common.basicInfo', Icon: UserRound },
  { key: 'links', label: 'relationship.label', Icon: Network },
] as const
type Tab = (typeof tabs)[number]['key']

function Avatar({ person }: { person: RoomPerson }) {
  return (
    <Portrait
      bot={{ title: person.name || '+', cover: person.avatar || '' }}
      className={'people-avatar ' + person.kind}
    />
  )
}

export function PeopleManager(props: Props) {
  const { room, bot, entry, onState, close } = props
  const path = 'rooms/' + room.id
  const [tab, chooseTab] = useState<Tab>('info')
  const [profileDirty, markProfile] = useState(false)
  const editing = useRef<RoomPerson | undefined>(undefined)
  const [rows, setRows] = useState<RoomPerson[]>()
  const [selected, select] = useState(entry.subject ?? '')
  const [saving, setSaving] = useState(false)
  const [error, fail] = useState('')
  const [listError, setListError] = useState('')
  const [notice, announce] = useState<{ target: 'room' | 'vault'; name: string }>()
  const [reload, refresh] = useState(0)
  const [query, search] = useState('')
  const [updating, setUpdating] = useState(false)
  const state = saving ? 'busy' : profileDirty ? 'dirty' : 'clean'
  const locked = saving || props.locked
  const names = displayNames(bot.characters, useLab('namesakes'), room.prefs.userName)
  const cast = new Map(bot.characters.map((c) => ['cast:' + c.id, c]))
  const guests = new Set(room.prefs.guestCharacters?.map((c) => 'cast:' + c.id))
  const kind = (p: RoomPerson) => (guests.has(p.subject) ? kinds.guest : kinds[p.kind])
  function label(p: RoomPerson) {
    const character = cast.get(p.subject)
    return (character && names.get(character.id)) || p.name
  }

  useLayoutEffect(() => {
    onState(state)
    return () => onState('clean')
  }, [state, onState])

  useEffect(() => {
    const ac = new AbortController()
    setUpdating(true)
    request<RoomPerson[]>(path + '/people', undefined, ac.signal)
      .then((items) => {
        if (ac.signal.aborted) return
        const draft = editing.current
        // A summary may register this exact NPC before the profile is saved.
        // Keep its textarea mounted so the user can still copy their work.
        const missing = draft && !items.some((p) => p.subject === draft.subject)
        setRows(missing ? [...items, draft] : items)
        // Refreshing the roster after a conflict must not dismiss a failed edit.
        setListError('')
        if (missing) fail(t('chat.peopleChanged'))
      })
      .catch((e) => {
        if (!ac.signal.aborted) setListError(errorText(e))
      })
      .finally(() => {
        if (!ac.signal.aborted) setUpdating(false)
      })
    return () => ac.abort()
  }, [path, reload, room.updated])

  const list = rows ?? []
  const person =
    list.find((r) => r.subject === selected) ??
    list.find((r) => r.kind === 'cast' && r.active) ??
    list.find((r) => r.active) ??
    list[0]
  const { subject, name } = person ?? {}
  useLayoutEffect(() => {
    editing.current = profileDirty ? person : undefined
    if (profileDirty && subject !== selected) select(subject)
  }, [profileDirty, person, selected, subject])
  const character = cast.get(subject)
  const participating = !!character && !room.prefs.disabledCharacterIds?.includes(character.id)
  const term = characterNameKey(query)
  const matching = list.filter((r) => {
    const c = cast.get(r.subject)
    return (
      !term ||
      [r.name, label(r), c?.group, ...(c?.keywords ?? []), ...(c?.speakerAliases ?? [])].some(
        (t) => t && characterNameKey(t).includes(term),
      )
    )
  })
  const groups = Object.values(kinds).map((title) => ({
    title,
    members: matching.filter((p) => kind(p) === title),
  }))
  function leaveProfile() {
    return !profileDirty || confirm(t('chat.confirmDiscardProfile'))
  }
  function pick(id: string, next: Tab = tab) {
    if (saving || ((id !== subject || next !== tab) && !leaveProfile())) return
    select(id)
    chooseTab(next)
    announce(undefined)
    fail('')
  }
  async function removeGuest() {
    if (locked || !character || !guests.has(subject) || character.actorSource) return
    const next = removeRoomGuest(bot, room.prefs.userName, character)
    if (!next) return
    setSaving(true)
    fail('')
    announce(undefined)
    try {
      await props.saveGuests(next, room.prefs)
    } catch (e) {
      fail(errorText(e))
    } finally {
      setSaving(false)
    }
  }
  async function promote(data: { target: 'room' | 'vault'; role: string; description: string }) {
    setSaving(true)
    fail('')
    announce(undefined)
    try {
      await saveRoomEdit(
        room,
        data,
        async (target) => {
          const result = await request<
            { target: 'room'; id: string; room: Room } | { target: 'vault'; id: string }
          >(path + '/people/promote', { ...data, subject, name, baseUpdated: target.updated })
          if (result.target === 'room') {
            props.change(result.room)
            markProfile(false)
            select('cast:' + result.id)
            search('')
          }
          announce({ target: result.target, name })
        },
        (fresh) => ({
          ...data,
          conflict: !!fresh.prefs.guestCharacters?.some(
            (p) => characterNameKey(p.name) === characterNameKey(name),
          ),
        }),
        props.refreshRoom,
      )
    } catch (e) {
      fail(errorText(e))
      throw e
    } finally {
      setSaving(false)
    }
  }
  function exit(next?: () => void) {
    if (saving || !leaveProfile()) return
    close()
    next?.()
  }
  const warning = (error || listError) && (
    <div role="alert" className="error people-error">
      {error || listError}
      <button
        type="button"
        className="secondary"
        disabled={saving}
        onClick={() => {
          fail('')
          setListError('')
          refresh((n) => n + 1)
        }}
      >
        {t('common.reloadList')}
      </button>
    </div>
  )
  return createPortal(
    <Modal title={t('chat.managePeople')} width={956} close={() => exit()}>
      {!rows ? (
        warning || <p role="status">{t('chat.loadingPeople')}</p>
      ) : (
        <div className="people-manager">
          <div
            className="people-sidebar"
            role="region"
            aria-label={t('chat.roomPeople')}
            aria-busy={updating}
          >
            <div className="row people-list-head">
              <h3>
                {t('chat.peopleHeading')}
                <small>{list.length}</small>
              </h3>
              <button type="button" disabled={locked} onClick={props.addGuest}>
                <BookUser size={15} />
                {t('library.addFromVault')}
              </button>
            </div>
            <CharacterExclusions
              room={room}
              change={props.change}
              saving={saving}
              setSaving={setSaving}
              disabled={locked || profileDirty}
            />
            <input
              type="search"
              aria-label={t('chat.searchPeople')}
              value={query}
              placeholder={t('chat.peopleSearchPlaceholder')}
              onChange={(e) => search(e.target.value)}
            />
            <div className="people-list">
              {groups.map(
                ({ title, members }) =>
                  members.length > 0 && (
                    <section key={title}>
                      <h4>
                        {t(title)} <span>{members.length}</span>
                      </h4>
                      {members.map((row) => {
                        const c = cast.get(row.subject)
                        const enabled =
                          c && c.enabled !== false && !room.prefs.disabledCharacterIds?.includes(c.id)
                        return (
                          <button
                            key={row.subject}
                            type="button"
                            disabled={saving}
                            aria-pressed={subject === row.subject}
                            className="people-person"
                            onClick={() => pick(row.subject)}
                          >
                            <Avatar person={row} />
                            <span>
                              <strong>{label(row)}</strong>
                              <small>
                                {c
                                  ? enabled
                                    ? c.group || t('chat.participating')
                                    : t('chat.participationOff')
                                  : t(kind(row))}
                              </small>
                              {subject === row.subject && profileDirty && (
                                <small className="people-dirty">{t('common.editing')}</small>
                              )}
                            </span>
                            {subject === row.subject && <ChevronRight size={16} />}
                          </button>
                        )
                      })}
                    </section>
                  ),
              )}
              {!matching.length && (
                <small>{list.length ? t('chat.noMatchingPeople') : t('chat.addPeopleHint')}</small>
              )}
            </div>
          </div>
          {person && (
            <div className="people-detail">
              <div className="people-hero">
                {bot.cover && <img alt="" className="people-cover" src={bot.cover} />}
                <Avatar person={person} />
                <div>
                  <div className="row">
                    <h2>{label(person)}</h2>
                    <small>{t(kind(person))}</small>
                  </div>
                  {character && (
                    <small>
                      {character.group ||
                        (character.always === false
                          ? t('library.activateByKeyword')
                          : t('library.alwaysInclude'))}
                    </small>
                  )}
                </div>
                {character && (
                  <button
                    type="button"
                    role="switch"
                    className="cast-participation"
                    aria-checked={participating && character.enabled !== false}
                    aria-label={t('chat.toggleParticipation', name)}
                    disabled={locked || character.enabled === false}
                    onClick={() => {
                      select(subject)
                      props.toggle([character.id], !participating)
                    }}
                  >
                    {character.enabled === false ? t('chat.disabledInStory') : t('chat.participate')}{' '}
                    <span className="cast-switch" aria-hidden="true" />
                  </button>
                )}
              </div>
              <div className="people-tabs" role="group" aria-label={t('chat.personDetails')}>
                {tabs.map(({ key, Icon, label }) => (
                  <button
                    type="button"
                    key={key}
                    aria-pressed={tab === key}
                    disabled={saving}
                    onClick={() => pick(subject, key)}
                  >
                    <Icon size={16} />
                    {t(label)}
                  </button>
                ))}
              </div>
              <div className="people-work">
                {props.castError && (
                  <span className="error" role="alert">
                    {props.castError}
                  </span>
                )}
                {warning}
                {tab === 'info' ? (
                  <PersonProfile
                    key={subject}
                    person={person}
                    room={room}
                    bot={bot}
                    locked={locked}
                    onDirty={markProfile}
                    editWork={() => exit(props.editWork)}
                    editGuest={props.editGuest}
                    removeGuest={removeGuest}
                    editPersona={() => exit(props.editPersona)}
                    promote={props.remote ? undefined : promote}
                  />
                ) : (
                  <PersonRelations
                    room={room}
                    person={person}
                    people={list}
                    openGraph={() => exit(props.openGraph)}
                  />
                )}
                {notice && (
                  <small role="status" className="person-success">
                    <Check size={15} />
                    {notice.target === 'room'
                      ? t('chat.personRegisteredInRoom', notice.name)
                      : t('chat.personSavedToVault', notice.name)}
                  </small>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>,
    document.body,
  )
}
