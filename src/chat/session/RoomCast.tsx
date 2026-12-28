import { t } from '../../i18n/index.ts'
import { RouteLink } from '../../shared/ui/RouteLink.tsx'
import { useState } from 'react'
import { ChevronRight, Pencil, Search } from 'lucide-react'
import { groupCast } from '../../../shared/characters/cast.ts'
import { activationKeywords, characterNameKey, type Bot, type Character } from '../../../shared/types.ts'
import { CharacterLabel, displayNames } from '../../shared/ui/CharacterLabel.tsx'
import { useLab } from '../../settings/labs/LabContext.tsx'

type Props = {
  botId: string
  characters: Character[]
  lore?: Bot['lore']
  userName?: string
  guests?: Character[]
  disabledIds?: string[]
  locked: boolean
  saving: boolean
  error: string
  edit: () => void
  inspect: (subject?: string) => void
  toggle: (ids: string[], enabled: boolean) => void
}

function Person({
  person,
  label,
  guest,
  linked,
  enabled,
  locked,
  toggle,
  inspect,
}: {
  person: Character
  label: string
  guest: boolean
  linked: boolean
  enabled: boolean
  locked: boolean
  toggle: Props['toggle']
  inspect: Props['inspect']
}) {
  const [expanded, show] = useState(false)
  return (
    <div className="cast-member">
      <div className="cast-line">
        <button
          type="button"
          className="cast-toggle"
          data-enabled={enabled}
          aria-label={t('session.cast.manageNamed', label)}
          aria-haspopup="dialog"
          disabled={locked}
          title={t('session.cast.manageNamed', label)}
          onClick={() => inspect('cast:' + person.id)}
        >
          {person.avatar ? (
            <img className="portrait" src={person.avatar} alt="" loading="lazy" />
          ) : (
            <span className="portrait placeholder" aria-hidden="true">
              {Array.from(person.name)[0]}
            </span>
          )}
          <span className="cast-member-name">
            <CharacterLabel name={person.name} label={label} />
          </span>
          {guest && <span className="cast-tag">{t('chat.roomOnly')}</span>}
        </button>
        <button
          type="button"
          role="switch"
          className="cast-participation"
          aria-checked={enabled}
          aria-label={t('chat.toggleParticipation', label)}
          title={label + (enabled ? t('session.cast.disableSuffix') : t('session.cast.enableSuffix'))}
          disabled={locked}
          onClick={() => toggle([person.id], !enabled)}
        >
          <span className="cast-switch" aria-hidden="true" />
        </button>
        <button
          type="button"
          className="icon cast-about"
          aria-label={t('session.cast.descriptionFor', label)}
          aria-expanded={expanded}
          title={expanded ? t('session.cast.collapseDescription') : t('session.cast.showDescription')}
          onClick={() => show(!expanded)}
        >
          <ChevronRight size={15} />
        </button>
      </div>
      {expanded && (
        <div className="cast-bio">
          <strong>{label}</strong> ·{' '}
          {!enabled
            ? t('session.cast.disabledHere')
            : linked
              ? t('session.cast.loreConditions')
              : person.always === false
                ? t('library.activateByKeyword')
                : t('library.alwaysInclude')}
          {person.role && <p>{t('session.cast.roleHere', person.role)}</p>}
          {!linked && person.always === false && (
            <p>
              {t('session.cast.triggerKeywords')}
              {activationKeywords(person).join(', ') || t('common.none')}
            </p>
          )}
          <p>{person.description || t('library.noDescription')}</p>
        </div>
      )}
    </div>
  )
}

export function RoomCast({
  botId,
  characters,
  lore,
  userName,
  guests,
  disabledIds,
  locked,
  saving,
  error,
  edit,
  toggle,
  inspect,
}: Props) {
  const [query, search] = useState('')
  const [collapsed, fold] = useState<Set<string>>(() => new Set())
  const off = new Set(disabledIds)
  const cast = characters.filter((c) => c.enabled !== false)
  const labels = displayNames(characters, useLab('namesakes'), userName)
  const guestIds = new Set(guests?.map((person) => person.id))
  const linked = new Set(lore?.map((entry) => entry.characterId))
  const term = characterNameKey(query)
  const count = (people: Character[]) => people.filter((c) => !off.has(c.id)).length
  const groups = groupCast(cast).map((group) =>
    group.key ? group : { ...group, name: t('common.uncategorized') },
  )
  const grouped = groups.some((g) => g.key)
  const matches = groups.flatMap((g) => {
    const members =
      !term || characterNameKey(g.name).includes(term)
        ? g.members
        : g.members.filter((c) =>
            [c.name, labels.get(c.id) ?? '', ...(c.keywords ?? [])].some((value) =>
              characterNameKey(value).includes(term),
            ),
          )
    return members.length ? [{ ...g, members }] : []
  })
  return (
    <div className="room-cast" data-scope-target="cast">
      <div className="cast-heading">
        <strong>{t('session.cast.participants')}</strong>
        <span className="cast-total" aria-live="polite">
          {t('session.cast.activeCount', count(cast), cast.length)}
        </span>
        <span className="spacer" />
        <RouteLink
          to={'edit/' + botId + '/cast'}
          title={t('session.cast.manageInStory')}
          className="cast-edit"
          disabled={locked}
          activate={edit}
        >
          <Pencil size={13} />
          {t('session.cast.editInStory')}
        </RouteLink>
      </div>
      {!!cast.length && (
        <label className="cast-lookup">
          <Search size={14} />
          <input
            type="search"
            aria-label={t('session.cast.search')}
            placeholder={t('chat.peopleSearchPlaceholder')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      )}
      {error && (
        <div className="error" role="alert">
          {error}
        </div>
      )}
      <small className="cast-hint" role="status">
        {saving
          ? t('common.saving')
          : locked
            ? t('session.cast.waitUntilIdle')
            : t('session.cast.participationHint')}
      </small>
      <div className="cast-list" aria-busy={saving}>
        {matches.map(({ key, name, members }) => {
          const on = count(members)
          const hidden = grouped && !term && collapsed.has(key)
          const bulk = (enable: boolean) => {
            const action = enable ? t('session.cast.enable') : t('common.turnOff')
            return (
              <button
                type="button"
                className="cast-bulk"
                disabled={locked}
                aria-label={
                  name + (term ? t('session.cast.allMatchingResults') : t('session.cast.allInGroup')) + action
                }
                onClick={() =>
                  toggle(
                    members.map((c) => c.id),
                    enable,
                  )
                }
              >
                {term ? t('session.cast.resultsPrefix') : t('session.cast.allPrefix')}
                {action}
              </button>
            )
          }
          return (
            <div key={key} className="cast-section">
              {grouped && (
                <div className="cast-group-head">
                  <button
                    type="button"
                    className="cast-fold"
                    title={name}
                    aria-expanded={!hidden}
                    disabled={!!term}
                    onClick={() => {
                      const next = new Set(collapsed)
                      if (hidden) next.delete(key)
                      else next.add(key)
                      fold(next)
                    }}
                  >
                    <ChevronRight size={14} />
                    <b>{name}</b>
                    <small>
                      {on}/{members.length}
                    </small>
                  </button>
                  {on < members.length && bulk(true)}
                  {on > 0 && bulk(false)}
                </div>
              )}
              {!hidden &&
                members.map((person) => (
                  <Person
                    key={person.id}
                    person={person}
                    label={labels.get(person.id) ?? person.name}
                    guest={guestIds.has(person.id)}
                    linked={linked.has(person.id)}
                    enabled={!off.has(person.id)}
                    locked={locked}
                    toggle={toggle}
                    inspect={inspect}
                  />
                ))}
            </div>
          )
        })}
        {!cast.length ? (
          <small>
            {characters.length ? t('session.cast.enableOrAdd') : t('session.cast.importFromVault')}
          </small>
        ) : !matches.length ? (
          <small>{t('common.noSearchResults')}</small>
        ) : null}
      </div>
    </div>
  )
}
