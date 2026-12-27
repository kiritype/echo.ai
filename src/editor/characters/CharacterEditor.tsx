import { t, locale } from '../../i18n/index.ts'
import { useRef, useState } from 'react'
import { ArrowUpToLine, Copy, ImagePlus, Images, RefreshCw, Trash2, Users } from 'lucide-react'
import type { Bot, Character } from '../../../shared/types.ts'
import { removeActor } from '../../../shared/characters/actors.ts'
import { releaseCharacterLore } from '../../../shared/works/lore.ts'
import { imageAccept } from '../../shared/api/files.ts'
import { ActorPicker } from '../../vault/characters/ActorPicker.tsx'
import { CharacterActivation } from './CharacterActivation.tsx'
import { CharacterImages } from '../../shared/ui/CharacterImages.tsx'
import { SpeakerAliases } from '../../shared/ui/SpeakerFields.tsx'
import { CharacterGroups } from './CharacterGroups.tsx'
import { NamesakeNotice } from '../../shared/ui/CharacterLabel.tsx'
import { WorkAssets } from '../assets/WorkAssets.tsx'
import { castSelection, CharacterIndex, face, type CharacterIndexControls } from './CharacterIndex.tsx'

type Props = CharacterIndexControls & {
  userName: string
  selected: string
  gallery: boolean
  showGallery: (value: boolean) => void
  change: (patch: Partial<Bot>) => void
  insert: (markup: string) => void
  upload: (file: File) => Promise<string>
}

export function CharacterEditor({
  bot,
  labels,
  userName,
  selected,
  select,
  query: search,
  search: filter,
  gallery,
  showGallery,
  change,
  insert,
  upload,
  run,
  notify,
}: Props) {
  const { characters, images } = bot
  const [picker, openPicker] = useState<'add' | 'refresh'>()
  const nameInput = useRef<HTMLInputElement>(null)
  const avatar = useRef<HTMLInputElement>(null)
  const selection = castSelection(bot, labels, selected, search)
  const { person, index, canMove } = selection
  const label = person?.name.trim() && labels.get(person.id)
  const linkedLore = person ? bot.lore.filter((item) => item.characterId === person.id) : []
  const imageCount = person ? images.filter((i) => !i.retired && i.characterId === person.id).length : 0

  function update(patch: Partial<Character>) {
    change({ characters: characters.map((c) => (c === person ? { ...c, ...patch } : c)) })
  }
  function append(list: Character[]) {
    filter('')
    showGallery(false)
    change({ characters: [...characters, ...list] })
    select(list[0].id)
    requestAnimationFrame(() => nameInput.current?.select())
  }
  function move(from: number, to: number) {
    if (from === to || from < 0 || to < 0 || to >= characters.length) return
    const ordered = characters.slice()
    const [item] = ordered.splice(from, 1)
    ordered.splice(to, 0, item)
    change({ characters: ordered })
    select(item.id)
    filter('')
  }
  function remove() {
    const warning = person.portable
      ? ' ' + t('character.remove.keepHistory')
      : imageCount
        ? t('character.remove.releaseImages', imageCount)
        : ''
    const loreWarning = linkedLore.length ? t('character.remove.disableLore', linkedLore.length) : ''
    if (!window.confirm(t('character.remove.confirm', label || t('character.unnamed'), warning, loreWarning)))
      return
    const rest = characters.filter((c) => c !== person)
    if (person.portable) change(removeActor(bot, person.id))
    else
      change({
        characters: rest,
        lore: releaseCharacterLore(bot.lore, person.id),
        images: images.map((i) => (i.characterId === person.id ? { ...i, characterId: undefined } : i)),
      })
    filter('')
    showGallery(false)
    select(rest[Math.min(index, rest.length - 1)]?.id ?? '')
  }
  return (
    <div className="cast-workspace">
      <CharacterIndex
        bot={bot}
        labels={labels}
        select={select}
        query={search}
        search={filter}
        run={run}
        notify={notify}
        selection={selection}
        append={append}
        move={move}
        addFromLibrary={() => openPicker('add')}
      />
      {picker && (
        <ActorPicker
          bot={bot}
          userName={userName}
          replace={picker === 'refresh' ? person : undefined}
          close={() => openPicker(undefined)}
          save={(next, id) => {
            change({ characters: next.characters, images: next.images })
            filter('')
            select(id)
            showGallery(false)
            notify(t('character.applyOnSave'))
          }}
        />
      )}
      {!person ? (
        <div className="cast-empty">
          <Users size={32} strokeWidth={1.5} />
          <b>{t('character.empty.addFirst')}</b>
          <p className="hint">
            {t('character.empty.setupHint')}
            <br />
            {t('character.empty.importHint')}
          </p>
        </div>
      ) : (
        <section className="stack cast-form" aria-label={t('character.selection.selected')}>
          {!canMove && (
            <div className="row editor-between">
              <small>{t('character.selection.filteredOut')}</small>
              <button type="button" className="secondary" onClick={() => filter('')}>
                {t('character.selection.showSelected')}
              </button>
            </div>
          )}
          <div className="row cast-tabs">
            <button type="button" aria-pressed={!gallery} onClick={() => showGallery(false)}>
              {t('character.settings')}
            </button>
            <button type="button" aria-pressed={gallery} onClick={() => showGallery(true)}>
              <Images size={15} />
              {t('character.imageCount', imageCount)}
            </button>
            <span className="spacer" />
            <button
              type="button"
              className="icon"
              title={t('character.duplicate')}
              onClick={() =>
                append([
                  {
                    ...person,
                    actorSource: undefined,
                    id: crypto.randomUUID(),
                  },
                ])
              }
            >
              <Copy size={16} />
            </button>
            <button type="button" className="icon" title={t('character.delete')} onClick={remove}>
              <Trash2 size={16} />
            </button>
          </div>
          {!!linkedLore.length && (
            <small className="hint">{t('character.linkedLoreHint', linkedLore.length)}</small>
          )}
          {!linkedLore.length && label && label !== person.name && (
            <small className="hint">
              <strong>{label}</strong>
              {' ' + t('character.namesakeHint')}
            </small>
          )}
          {label === person.name && <NamesakeNotice people={characters} name={person.name} id={person.id} />}
          {gallery ? (
            <CharacterImages
              person={person}
              label={label}
              images={images}
              change={(images) => change({ images })}
              insert={insert}
              upload={upload}
            />
          ) : (
            <>
              <div className="row cast-profile">
                <div>
                  <input
                    ref={avatar}
                    type="file"
                    hidden
                    aria-label={t('character.avatar.file')}
                    accept={imageAccept}
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      e.target.value = ''
                      if (file)
                        void upload(file)
                          .then((avatar) => update({ avatar }))
                          .catch(() => {})
                    }}
                  />
                  <button
                    className="cast-face cast-avatar"
                    type="button"
                    aria-label={person.avatar ? t('character.avatar.replace') : t('character.avatar.add')}
                    title={person.avatar ? t('character.avatar.replace') : t('character.avatar.add')}
                    onClick={() => avatar.current?.click()}
                  >
                    {face(person)}
                    <ImagePlus size={21} />
                  </button>
                  {person.avatar && (
                    <button type="button" className="cast-clear" onClick={() => update({ avatar: '' })}>
                      {t('character.avatar.remove')}
                    </button>
                  )}
                </div>
                <div className="field spacer">
                  <div className="row editor-between">
                    <label htmlFor="cast-name">{t('character.name')}</label>
                    {index > 0 && (
                      <button type="button" className="cast-primary" onClick={() => move(index, 0)}>
                        <ArrowUpToLine size={14} />
                        {t('character.moveToTop')}
                      </button>
                    )}
                  </div>
                  <input
                    id="cast-name"
                    ref={nameInput}
                    value={person.name}
                    maxLength={100}
                    placeholder={t('character.namePlaceholder')}
                    onChange={(e) => update({ name: e.target.value })}
                  />
                </div>
              </div>
              <SpeakerAliases
                value={person.speakerAliases}
                change={(speakerAliases) => update({ speakerAliases })}
              />
              <CharacterGroups
                characters={characters}
                labels={labels}
                person={person}
                change={(characters) => change({ characters })}
              />
              {person.portable && (
                <div className="actor-work stack">
                  <div className="row editor-between">
                    <b>
                      {person.actorSource
                        ? t('character.vaultVersion', person.actorSource.version)
                        : t('character.workCopy')}
                    </b>
                    {person.actorSource && (
                      <button type="button" className="secondary" onClick={() => openPicker('refresh')}>
                        <RefreshCw size={14} />
                        {t('character.refreshFromSource')}
                      </button>
                    )}
                  </div>
                  <label className="field">
                    {t('character.role')}
                    <textarea
                      id="cast-role"
                      rows={2}
                      placeholder={t('character.rolePlaceholder')}
                      maxLength={3000}
                      value={person.role ?? ''}
                      onChange={(e) => update({ role: e.target.value })}
                    />
                  </label>
                  <WorkAssets
                    key={person.id}
                    fieldId="cast-role"
                    text={person.role ?? ''}
                    assets={person.assets}
                    change={(assets, role) => update({ assets, role: role ?? person.role })}
                  />
                  <label className="row">
                    <input
                      type="checkbox"
                      checked={person.expressionMode !== 'off'}
                      onChange={(e) => update({ expressionMode: e.target.checked ? 'auto' : 'off' })}
                    />
                    {t('character.allowImages')}
                  </label>
                </div>
              )}
              <div className="field">
                <div className="row editor-between">
                  <label htmlFor="cast-profile">{t('character.profileLabel')}</label>
                  <small>
                    {t(
                      'character.profileSize',
                      person.description.length.toLocaleString(locale()),
                      new Blob([person.description]).size.toLocaleString(locale()),
                    )}
                  </small>
                </div>
                <textarea
                  id="cast-profile"
                  rows={9}
                  value={person.description}
                  maxLength={100000}
                  placeholder={t('character.profilePlaceholder')}
                  onChange={(e) => update({ description: e.target.value })}
                />
                <WorkAssets
                  key={person.id}
                  fieldId="cast-profile"
                  text={person.description}
                  assets={person.assets}
                  change={(assets, description) =>
                    update({ assets, description: description ?? person.description })
                  }
                />
              </div>
              <CharacterActivation person={person} linkedLore={linkedLore} update={update} />
            </>
          )}
        </section>
      )}
    </div>
  )
}
