import { t } from '../../i18n/index.ts'
import { RouteLink } from '../../shared/ui/RouteLink.tsx'
import { useLayoutEffect, useState } from 'react'
import { BookMarked, Pencil, Trash2, UserRoundPlus } from 'lucide-react'
import type { RoomPerson } from '../../../shared/characters/people.ts'
import { renderNames } from '../../../shared/chat/names.ts'
import { activationKeywords, characterNameKey, type Bot, type Room } from '../../../shared/types.ts'
import './personProfile.css'

type Registration = { target: 'room' | 'vault'; role: string; description: string }
type Props = {
  person: RoomPerson
  room: Room
  bot: Bot
  locked: boolean
  editWork?: () => void
  editGuest?: (id: string) => void
  removeGuest?: () => void
  editPersona?: () => void
  promote?: (data: Registration) => Promise<void>
  onDirty: (dirty: boolean) => void
}

function RegisterPerson({ locked, promote, onDirty }: Pick<Props, 'locked' | 'promote' | 'onDirty'>) {
  const [description, describe] = useState('')
  const [role, assign] = useState('')
  const [savedProfile, markSaved] = useState<string>()
  const [saving, submit] = useState<Registration['target']>()
  const disabled = locked || !!saving
  const dirty = description.trim() !== (savedProfile ?? '') || !!role.trim()

  useLayoutEffect(() => {
    onDirty(dirty)
    return () => onDirty(false)
  }, [dirty, onDirty])

  async function register(target: Registration['target']) {
    if (!promote || disabled) return
    submit(target)
    try {
      await promote({ target, description: description.trim(), role: target === 'room' ? role.trim() : '' })
      // Keep the form for a subsequent room registration. A room role is never saved to the vault.
      if (target === 'vault') markSaved(description.trim())
    } catch {
      // The manager displays the error and keeps this draft open for retry.
    } finally {
      submit(undefined)
    }
  }

  return (
    <section className="person-profile stack">
      <div>
        <h3>{t('chat.registerCharacter')}</h3>
        <small>{t('chat.registrationHistoryHint')}</small>
      </div>
      <label className="field">
        {t('chat.profile')}
        <textarea
          rows={4}
          maxLength={70000}
          disabled={disabled}
          value={description}
          onChange={(e) => describe(e.target.value)}
          placeholder={t('library.profilePlaceholder')}
        />
      </label>
      <label className="field">
        {t('chat.roomRole')}
        <textarea
          rows={2}
          maxLength={3000}
          disabled={disabled}
          value={role}
          onChange={(e) => assign(e.target.value)}
          placeholder={t('chat.rolePlaceholder')}
        />
      </label>
      <small>{t('chat.vaultCopyScope')}</small>
      <div className="person-profile-actions">
        <button
          type="button"
          className="secondary"
          disabled={disabled || savedProfile !== undefined}
          onClick={() => register('vault')}
        >
          <BookMarked size={16} />
          {savedProfile !== undefined
            ? t('chat.savedToVault')
            : saving === 'vault'
              ? t('common.saving')
              : t('chat.saveCharacterToVault')}
        </button>
        <button type="button" className="primary" disabled={disabled} onClick={() => register('room')}>
          <UserRoundPlus size={16} />
          {saving === 'room' ? t('chat.registering') : t('chat.registerInRoom')}
        </button>
      </div>
    </section>
  )
}

export function PersonProfile(props: Props) {
  const { person, room, bot, locked, editWork, editGuest, editPersona, promote, onDirty } = props
  const { prefs } = room
  if (person.kind === 'npc') {
    if (!person.active || !promote)
      return (
        <p className="person-profile hint">
          {person.active ? t('chat.registrationDesktopOnly') : t('chat.registrationNameConflict')}
        </p>
      )
    return <RegisterPerson key={person.subject} locked={locked} promote={promote} onDirty={onDirty} />
  }

  const cast = bot.characters.find((c) => 'cast:' + c.id === person.subject)
  const currentPersona = 'persona:' + (prefs.personaSource?.id ?? characterNameKey(prefs.userName))
  if (!cast && person.subject !== currentPersona)
    return <p className="person-profile hint">{t('chat.inactivePerson')}</p>

  const guest = cast && prefs.guestCharacters?.some((c) => c.id === cast.id)
  const edit = !cast ? editPersona : guest ? editGuest && (() => editGuest(cast.id)) : editWork
  const render = (text: string) =>
    renderNames(text, { title: bot.title, userName: prefs.userName, self: cast?.name })
  const linked = cast && bot.lore.some((item) => item.characterId === cast.id)
  const byKeyword = cast?.always === false && !linked
  return (
    <section className="person-profile stack">
      <div className="person-profile-heading">
        <h3>{cast ? t('chat.characterProfile') : t('chat.myPersona')}</h3>
        <div className="person-profile-actions">
          {edit && cast && !guest ? (
            <RouteLink
              to={'edit/' + room.botId + '/cast'}
              className="secondary"
              disabled={locked}
              activate={edit}
            >
              <Pencil size={14} />
              {t('chat.editInStory')}
            </RouteLink>
          ) : (
            edit && (
              <button type="button" className="secondary" disabled={locked} onClick={edit}>
                <Pencil size={14} />
                {!cast ? t('chat.editPersona') : t('chat.manageRoomCharacter')}
              </button>
            )
          )}
          {guest && !cast.actorSource && props.removeGuest && (
            <button type="button" className="actor-remove" disabled={locked} onClick={props.removeGuest}>
              <Trash2 size={14} />
              {t('chat.removeRoomCharacter')}
            </button>
          )}
        </div>
      </div>
      {cast && (
        <dl className="person-profile-info">
          {cast.firstSeenTurn !== undefined && (
            <>
              <dt>{t('chat.automaticRegistration')}</dt>
              <dd>{t('chat.firstAppearanceTurn', cast.firstSeenTurn)}</dd>
            </>
          )}
          {cast.role && (
            <>
              <dt>{t('chat.role')}</dt>
              <dd>{render(cast.role)}</dd>
            </>
          )}
          <dt>{t('common.group')}</dt>
          <dd>{cast.group || t('common.uncategorized')}</dd>
          <dt>{t('library.activationConditions')}</dt>
          <dd>
            {linked
              ? t('chat.linkedLoreConditions')
              : byKeyword
                ? t(
                    'chat.keywordScanTurns',
                    cast.scanTurns ?? 3,
                    cast.includeOpening !== false ? t('chat.includeOpeningSuffix') : '',
                  )
                : t('library.alwaysInclude')}
          </dd>
          {byKeyword && (
            <>
              <dt>{t('library.activationKeywords')}</dt>
              <dd>{activationKeywords(cast).map(render).join(', ') || t('common.none')}</dd>
            </>
          )}
          {!!cast.speakerAliases?.length && (
            <>
              <dt>{t('chat.dialogueAliases')}</dt>
              <dd>{cast.speakerAliases.join(', ')}</dd>
            </>
          )}
        </dl>
      )}
      <p className="person-profile-description">
        {render(cast ? cast.description : prefs.persona) || t('library.noDescription')}
      </p>
    </section>
  )
}
