import { t, locale, localizeMessage, useLocale } from '../../i18n/index.ts'
import { useEffect, useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { BookUser, Check, RefreshCw, Search, Trash2 } from 'lucide-react'
import {
  actorProfile,
  matchesActor,
  checkActor,
  insertActor,
  removeActor,
  type ActorCard,
  type ActorLibrary,
  type ActorOptions,
} from '../../../shared/characters/actors.ts'
import { combinedBot, groupCast } from '../../../shared/characters/cast.ts'
import { renderNames } from '../../../shared/chat/names.ts'
import { cleanAliases, invalidAliases, speakerAliasesHint } from '../../../shared/chat/speakers.ts'
import { SpeakerAliases } from '../../shared/ui/SpeakerFields.tsx'
import { characterNameKey, type Bot, type Character, type Prefs, type Room } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { CharacterLabel, displayNames, NamesakeNotice } from '../../shared/ui/CharacterLabel.tsx'
import { useLab } from '../../settings/labs/LabContext.tsx'
import { ActivationKeys, type KeySettings } from '../../shared/ui/ActivationKeys.tsx'
import { Modal } from '../../shared/ui/Modal.tsx'

type PickerProps = {
  bot: Bot
  userName: string
  room?: Room
  manage?: boolean
  guestId?: string
  replace?: Character
  locked?: boolean
  save: (next: Bot, id: string) => Promise<void> | void
  close: () => void
}

export function RoomActorDialog({
  close,
  guestId,
  bot,
  room,
  locked,
  save,
}: {
  bot: Bot
  room: Room
  locked: boolean
  close: () => void
  guestId?: string
  save: (patch: Pick<Prefs, 'guestCharacters' | 'guestImages'>, original: Prefs) => Promise<void>
}) {
  useLocale()
  // Keep this editor's starting copy while an automatic summary adds other guests.
  const [prefs] = useState(room.prefs)
  async function apply(next: Bot) {
    const people = new Set(bot.characters.map((c) => c.id))
    const images = new Set(bot.images.map((image) => image.id))
    await save(
      {
        guestCharacters: next.characters.filter((c) => !people.has(c.id)),
        guestImages: next.images.filter((image) => !images.has(image.id)),
      },
      prefs,
    )
  }
  return (
    <ActorPicker
      room={{ ...room, prefs }}
      bot={combinedBot(bot, prefs)}
      locked={locked}
      manage={!!guestId}
      guestId={guestId}
      userName={prefs.userName}
      close={close}
      save={apply}
    />
  )
}

// Editing a local copy has to keep working after its source has been changed or deleted.
function localCard(person: Character, bot: Bot): ActorCard {
  return {
    id: person.actorSource?.id ?? person.id,
    version: person.actorSource?.version ?? 1,
    folderId: null,
    name: person.name,
    avatar: person.avatar,
    description: person.description,
    assets: person.assets,
    appearance: '',
    personality: '',
    speech: '',
    examples: '',
    includeName: person.includeName,
    keywords: person.keywords ?? [],
    speakerAliases: person.speakerAliases,
    always: person.always !== false,
    scanTurns: person.scanTurns ?? 3,
    includeOpening: person.includeOpening !== false,
    expressions: bot.images
      .filter((i) => !i.retired && i.characterId === person.id)
      .map((i) => ({
        id: i.expressionId ?? i.id,
        url: i.url,
        description: i.description ?? '',
        outfit: '',
        emotion: '',
      })),
  }
}

export function ActorPicker(props: PickerProps) {
  useLocale()
  const { room, replace, manage } = props
  const distinguishNamesakes = useLab('namesakes')
  const [library, loaded] = useState<ActorLibrary>()
  const [attempt, retry] = useState(0)
  const [error, fail] = useState('')
  const [busy, saving] = useState(false)
  const [query, search] = useState('')
  const [folder, filter] = useState('')
  const [choice, choose] = useState('')
  const [edited, dirty] = useState(false)
  const [draft, discard] = useState(0)
  useEffect(() => {
    let current = true
    fail('')
    request<ActorLibrary>('actors').then(
      (result) => current && loaded(result),
      (e) => current && fail(errorText(e)),
    )
    return () => {
      current = false
    }
  }, [attempt])

  function canLeave() {
    return !busy && (!edited || confirm(t('vault.actorPicker.confirmDiscard')))
  }
  function close() {
    if (canLeave()) props.close()
  }
  function reset() {
    fail('')
    if (edited) discard((version) => version + 1)
    dirty(false)
    choose('')
  }
  const term = characterNameKey(query)
  const cards = library?.items ?? []
  const sourceLabels = displayNames(cards, distinguishNamesakes)
  const castLabels = displayNames(props.bot.characters, distinguishNamesakes, room?.prefs.userName)
  const labels = manage ? castLabels : sourceLabels
  const choices = manage
    ? (room?.prefs.guestCharacters ?? [])
    : cards.filter((c) => !folder || (c.folderId ?? 'none') === folder)
  const visible = choices.filter((c) => matchesActor(c, labels.get(c.id), term))
  const selected =
    replace ??
    (props.guestId
      ? visible.find((c) => c.id === props.guestId)
      : (visible.find((c) => c.id === choice) ?? visible[0]))
  const person =
    replace ?? (manage ? room?.prefs.guestCharacters?.find((c) => c.id === selected?.id) : undefined)
  const source = cards.find((c) => c.id === (person ? person.actorSource?.id : selected?.id))
  const title = replace
    ? t('character.refreshFromSource')
    : manage
      ? t('vault.actorPicker.manageRoomTitle')
      : room
        ? t('vault.actorPicker.addToRoomTitle')
        : t('vault.actorPicker.addToWorkTitle')
  const missing = replace && !source

  return createPortal(
    <Modal title={title} close={close} width={replace || props.guestId ? 550 : 796}>
      {!library ? (
        error ? (
          <div className="row">
            <span className="error" role="alert">
              {error}
            </span>
            <button type="button" className="secondary" onClick={() => retry(attempt + 1)}>
              {t('vault.actorPicker.reload')}
            </button>
          </div>
        ) : (
          <small>{t('vault.actorPicker.loading')}</small>
        )
      ) : missing || (!choices.length && !folder && !replace) ? (
        <div className="stack actor-empty">
          <BookUser size={32} />
          <b>
            {missing
              ? t('vault.actorPicker.sourceMissing')
              : manage
                ? t('vault.actorPicker.noRoomCharacters')
                : t('vault.actorPicker.empty')}
          </b>
          <p className="hint">
            {missing ? t('vault.actorPicker.preservedWorkCopy') : t('vault.actorPicker.createOnDesktop')}
          </p>
          <button type="button" className="secondary" onClick={close}>
            {t('vault.actorPicker.confirm')}
          </button>
        </div>
      ) : (
        <div className="actor-picker">
          <small className="actor-scope">
            {room ? t('vault.actorPicker.roomScope') : t('vault.actorPicker.workScope')}
          </small>
          <div className="actor-cols">
            {!replace && !props.guestId && (
              <div className="actor-browser">
                <label className="actor-search">
                  <Search size={15} />
                  <input
                    type="search"
                    aria-label={t('vault.actorPicker.search')}
                    placeholder={t('vault.actorPicker.searchPlaceholder')}
                    value={query}
                    disabled={busy}
                    onChange={(e) => {
                      if (!canLeave()) return
                      reset()
                      search(e.target.value)
                    }}
                  />
                </label>
                {!manage && library.folders.length > 0 && (
                  <select
                    aria-label={t('vault.actorPicker.folder')}
                    value={folder}
                    disabled={busy}
                    onChange={(e) => {
                      if (!canLeave()) return
                      reset()
                      filter(e.target.value)
                    }}
                  >
                    <option value="">{t('vault.actorPicker.allFolders')}</option>
                    <option value="none">{t('common.uncategorized')}</option>
                    {library.folders.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}
                      </option>
                    ))}
                  </select>
                )}
                <div className="actor-choices">
                  {visible.map((c) => (
                    <button
                      type="button"
                      key={c.id}
                      disabled={busy}
                      aria-pressed={c === selected}
                      onClick={() => {
                        if (c === selected || !canLeave()) return
                        reset()
                        choose(c.id)
                      }}
                    >
                      <span className="cast-face">
                        {c.avatar ? <img src={c.avatar} loading="lazy" alt="" /> : Array.from(c.name)[0]}
                      </span>
                      <span className="cast-label">
                        <b>
                          <CharacterLabel name={c.name} label={labels.get(c.id)} />
                        </b>
                        <small>
                          {'expressions' in c
                            ? t(
                                'vault.actorPicker.imageCount',
                                c.expressions.length + (c.assets?.length ?? 0),
                              )
                            : c.group || t('common.uncategorized')}{' '}
                          · {c.always === false ? t('common.keywords') : t('library.alwaysInclude')}
                        </small>
                      </span>
                      {c === selected && <Check size={16} />}
                    </button>
                  ))}
                </div>
              </div>
            )}
            {selected && (source || person) ? (
              <ActorForm
                {...props}
                key={selected.id + '-' + draft}
                close={close}
                source={source}
                sourceLabel={source && sourceLabels.get(source.id)}
                person={person}
                personLabel={person && castLabels.get(person.id)}
                busy={busy}
                saving={saving}
                dirty={() => dirty(true)}
                dismiss={props.close}
              />
            ) : (
              <small>{t('common.noSearchResults')}</small>
            )}
          </div>
        </div>
      )}
    </Modal>,
    document.body,
  )
}

function ActorForm({
  bot,
  userName,
  room,
  person,
  source,
  personLabel,
  sourceLabel,
  manage,
  locked,
  save,
  close,
  dismiss,
  busy,
  saving,
  dirty,
}: PickerProps & {
  person?: Character
  source?: ActorCard
  personLabel?: string
  sourceLabel?: string
  busy: boolean
  saving: (value: boolean) => void
  dirty: () => void
  dismiss: () => void
}) {
  useLocale()
  const distinguishNamesakes = useLab('namesakes')
  const groups = useId()
  const [refresh, setRefresh] = useState(!manage)
  // Promoted room characters have no library original to edit. Keep deleted
  // library copies on their existing path, even when the source cannot load.
  const localProfile = !!room && !!manage && !!person && !person.actorSource
  const [description, setDescription] = useState(person?.description ?? '')
  const [error, fail] = useState('')
  const [options, setOptions] = useState<ActorOptions>({
    name: person?.name ?? source!.name,
    group: person?.group ?? '',
    role: person?.role ?? '',
    expressionMode: person?.expressionMode ?? 'auto',
  })
  // Refreshing a profile must not overwrite a copy's local trigger rules or aliases.
  // An omitted includeName belongs to a legacy copy, even if its source now has a value.
  const [keys, setKeys] = useState<KeySettings>(() => {
    const current = person ?? source!
    return { includeName: current.includeName, keywords: current.keywords ?? [] }
  })
  const card = refresh && source ? source : localCard(person!, bot)
  const [speakerAliases, setAliases] = useState(() => (person ?? source!).speakerAliases)
  const copy = {
    ...card,
    ...keys,
    description: localProfile ? description : card.description,
    speakerAliases: cleanAliases(speakerAliases),
  }
  const linked = !!person && bot.lore.some((entry) => entry.characterId === person.id)
  function changeAliases(value: string[]) {
    dirty()
    setAliases(value)
    fail('')
  }
  function changeKeys(value: KeySettings) {
    dirty()
    setKeys(value)
    fail('')
  }
  const local = {
    ...options,
    name: options.name.trim(),
    group: options.group.trim(),
    role: options.role.trim(),
  }
  const { prefs } = room ?? {}
  const prompt = prefs
    ? [
        bot.prompt,
        prefs.guidance,
        prefs.note,
        ...prefs.notes.filter((n) => n.enabled).map((n) => n.content),
      ].join('\n')
    : bot.prompt
  const {
    errors: actorErrors,
    warnings,
    imagesAllowed,
  } = checkActor({ ...bot, prompt }, copy, local, userName, person?.id, distinguishNamesakes)
  const errors = actorErrors.map((item) => localizeMessage(item))
  if (characterNameKey(local.group) === '미분류') errors.push(t('vault.actorPicker.groupHint'))
  if (copy.keywords.some((word) => word.length > 100)) errors.push(t('library.keywordLength'))
  if (invalidAliases(speakerAliases)) errors.push(localizeMessage(speakerAliasesHint))
  const preview = [local.role, refresh ? actorProfile(copy) : copy.description]
    .filter(Boolean)
    .map((value) => renderNames(value, { title: bot.title, userName, self: local.name }))
    .join('\n\n')

  const count = card.expressions.length + (card.assets?.length ?? 0)

  function update(patch: Partial<ActorOptions>) {
    dirty()
    setOptions({ ...options, ...patch })
    fail('')
  }
  async function commit(remove = false) {
    if (busy || locked || (!remove && errors.length)) return
    if (remove && !confirm(t('vault.actorPicker.confirmRemove', personLabel))) return
    saving(true)
    fail('')
    try {
      let next: Bot
      if (remove && person) next = removeActor(bot, person.id)
      else if (!refresh && person) {
        next = {
          ...bot,
          characters: bot.characters.map((c) =>
            c.id === person.id
              ? {
                  ...c,
                  ...local,
                  description: copy.description,
                  group: local.group || undefined,
                  ...keys,
                  speakerAliases: copy.speakerAliases,
                }
              : c,
          ),
        }
      } else next = insertActor(bot, copy, local, person?.id)
      await save(next, person?.id ?? next.characters.at(-1)!.id)
      dismiss()
    } catch (e) {
      fail(errorText(e))
    } finally {
      saving(false)
    }
  }
  return (
    <div className="actor-details">
      <fieldset disabled={busy || locked} className="actor-scroll stack">
        <div className="actor-heading row">
          <span className="cast-face">
            {card.avatar ? <img src={card.avatar} alt="" /> : Array.from(card.name)[0]}
          </span>
          <span>
            <b>{refresh ? sourceLabel : personLabel}</b>
            <small>
              {localProfile
                ? t('vault.actorPicker.roomOnly')
                : (refresh ? t('vault.actorPicker.source') : t('vault.actorPicker.roomCopy')) +
                  ' v' +
                  card.version}
              {' · '}
              {linked
                ? t('character.list.linkedLore')
                : card.always
                  ? t('library.alwaysInclude')
                  : t('vault.actorPicker.scanTurns', card.scanTurns)}
            </small>
          </span>
        </div>
        {person && (
          <div className="actor-revision stack">
            {refresh && personLabel !== person.name && (
              <strong>{t('vault.actorPicker.updateTarget', personLabel)}</strong>
            )}
            {!refresh && source && sourceLabel !== source.name && (
              <strong>{t('vault.actorPicker.linkedSource', sourceLabel)}</strong>
            )}
            <small>
              {!source
                ? person?.actorSource
                  ? t('vault.actorPicker.deletedSourceHint')
                  : t('vault.actorPicker.registeredHere')
                : refresh
                  ? t('vault.actorPicker.updateSummary', person.actorSource?.version, source.version)
                  : t('vault.actorPicker.sourceVersion', source.version)}
            </small>
            {manage && source && source.version !== person.actorSource?.version && (
              <button type="button" className="secondary" onClick={() => setRefresh(!refresh)}>
                <RefreshCw size={14} />
                {refresh ? t('vault.actorPicker.keepCopy') : t('vault.actorPicker.previewSource')}
              </button>
            )}
          </div>
        )}
        {!distinguishNamesakes && (
          <NamesakeNotice people={bot.characters} name={local.name} id={person?.id} />
        )}
        {warnings.map((text) => (
          <p className="actor-warning" key={text}>
            {localizeMessage(text)}
          </p>
        ))}
        <div className="fields">
          <label className="field">
            {room ? t('vault.actorPicker.nameInRoom') : t('vault.actorPicker.nameInWork')}
            <input value={options.name} maxLength={100} onChange={(e) => update({ name: e.target.value })} />
          </label>
          <label className="field">
            {t('character.group.membership')}
            <input
              list={groups}
              value={options.group}
              placeholder={t('vault.actorPicker.groupPlaceholder')}
              maxLength={40}
              onChange={(e) => update({ group: e.target.value })}
            />
            <datalist id={groups}>
              {groupCast(bot.characters)
                .filter((g) => g.key)
                .map((g) => (
                  <option key={g.key} value={g.name} />
                ))}
            </datalist>
          </label>
        </div>
        {localProfile && (
          <label className="field">
            {t('vault.actorPicker.roomProfile')}
            <textarea
              rows={4}
              value={description}
              maxLength={70000}
              placeholder={t('library.profilePlaceholder')}
              onChange={(e) => {
                dirty()
                setDescription(e.target.value)
                fail('')
              }}
            />
          </label>
        )}
        <label className="field">
          {room ? t('chat.roomRole') : t('character.role')}
          <textarea
            rows={2}
            value={options.role}
            placeholder={t('vault.actorPicker.roleExample')}
            maxLength={3000}
            onChange={(e) => update({ role: e.target.value })}
          />
        </label>
        <SpeakerAliases value={speakerAliases} change={changeAliases} />
        {refresh && person && source && (
          <button
            type="button"
            className="secondary"
            onClick={() => changeAliases(source.speakerAliases ?? [])}
          >
            {t('vault.actorPicker.useSourceAliases')}
          </button>
        )}
        {linked ? (
          <small>{t('vault.actorPicker.inheritLore')}</small>
        ) : (
          <>
            <ActivationKeys
              name={local.name}
              keywords={keys.keywords}
              includeName={keys.includeName}
              always={card.always}
              change={changeKeys}
            />
            {refresh && person && source && (
              <button
                type="button"
                className="secondary"
                onClick={() => changeKeys({ includeName: source.includeName, keywords: source.keywords })}
              >
                {t('vault.actorPicker.useSourceKeywords')}
              </button>
            )}
          </>
        )}
        {count > 0 && (
          <div className="stack actor-expressions">
            <label className="row">
              <input
                type="checkbox"
                checked={options.expressionMode !== 'off'}
                onChange={(e) => update({ expressionMode: e.target.checked ? 'auto' : 'off' })}
              />
              {t('vault.actorPicker.allowImages', count)}
            </label>
            {!!card.assets?.length && (
              <small>
                {t('vault.actorPicker.markdownImages', card.assets.length)}
                {!room && ' ' + t('vault.actorPicker.zipHint')}
              </small>
            )}
            {card.expressions.length > 0 && (
              <div className="actor-pictures" data-active={imagesAllowed}>
                {card.expressions.map((exp) => {
                  const title = [exp.outfit, exp.emotion, exp.description].filter(Boolean).join(' · ')
                  return (
                    <figure key={exp.id} title={title}>
                      <img loading="lazy" src={exp.url} alt={title} />
                      <figcaption>{exp.emotion || exp.description}</figcaption>
                    </figure>
                  )
                })}
              </div>
            )}
            <small>
              {imagesAllowed ? t('vault.actorPicker.modelImageHint') : t('vault.actorPicker.textOnly')}
            </small>
          </div>
        )}
        {person && local.name !== person.name && <small>{t('vault.actorPicker.renameHint')}</small>}
        <details className="actor-profile" open>
          <summary>
            {t(
              'vault.actorPicker.previewTokens',
              Math.ceil(new Blob([preview]).size / 3).toLocaleString(locale()),
            )}
          </summary>
          <p>{preview || t('vault.actorPicker.emptyProfile')}</p>
        </details>
        {!localProfile && <small>{t('vault.actorPicker.contextHint')}</small>}
      </fieldset>
      {(error || errors.length > 0) && (
        <div className="error" role="alert">
          {error || errors.join(' ')}
        </div>
      )}
      <div className="actor-actions row">
        {manage && (
          <button
            type="button"
            className="actor-remove"
            disabled={busy || locked}
            onClick={() => commit(true)}
          >
            <Trash2 size={14} />
            {t('vault.actorPicker.removeFromRoom')}
          </button>
        )}
        <span className="spacer" />
        <button type="button" className="secondary" disabled={busy} onClick={close}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={busy || locked || !!errors.length}
          onClick={() => commit()}
        >
          {busy
            ? t('common.saving')
            : person
              ? refresh
                ? t('vault.actorPicker.updateCopy')
                : t('vault.actorPicker.saveInRoom')
              : room
                ? t('vault.actorPicker.addToRoom')
                : t('vault.actorPicker.addToWork')}
        </button>
      </div>
    </div>
  )
}
