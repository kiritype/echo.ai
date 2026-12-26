import { t, useLocale } from '../../i18n/index.ts'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Trash2, UsersRound } from 'lucide-react'
import { matchesActor, type ActorCard, type ActorLibrary } from '../../../shared/characters/actors.ts'
import { characterNameKey } from '../../../shared/types.ts'
import type { Gallery } from '../../../shared/works/gallery.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { MarkdownEditor } from './MarkdownEditor.tsx'
import { CharacterLabel, displayNames } from '../../shared/ui/CharacterLabel.tsx'
import { useLab } from '../../settings/labs/LabContext.tsx'
import { ProfileOptions } from './ProfileOptions.tsx'
import { ActorPreview } from './ActorPreview.tsx'
import { upload } from '../../shared/api/files.ts'
import { useVaultIndex, VaultIndex } from '../VaultIndex.tsx'
import { ActorIdentity, Portrait } from './ActorIdentity.tsx'
import { AssetReview } from './AssetReview.tsx'
import { Expressions } from './Expressions.tsx'
import { actorChanged, duplicate, newCard, profileAssets, validateDraft } from './actorDraft.ts'
import { cleanAliases } from '../../../shared/chat/speakers.ts'

const sections = {
  profile: 'common.edit',
  preview: 'common.preview',
  expressions: 'vault.actor.expressions',
} as const
type Section = keyof typeof sections

export function ActorLibraryPanel({ onDirty }: { onDirty: (dirty: boolean) => void }) {
  useLocale()
  const distinguishNamesakes = useLab('namesakes')
  const [library, setLibrary] = useState<ActorLibrary>()
  const [gallery, setGallery] = useState<Gallery>()
  const [galleryError, setGalleryError] = useState('')
  const [loadAttempt, refresh] = useState(0)
  const [draft, setDraft] = useState<ActorCard>()
  const [error, warn] = useState('')
  const [tab, show] = useState<Section>('profile')
  const index = useVaultIndex()
  const {
    folder,
    setFolder,
    query,
    search,
    selected,
    select,
    folderDraft,
    setFolderDraft,
    busy,
    wait,
    notice,
    notify,
  } = index
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => {
    let active = true
    setGalleryError('')
    request<Gallery>('gallery').then(
      (data) => {
        if (active) setGallery(data)
      },
      (e) => {
        if (active) setGalleryError(errorText(e))
      },
    )
    return () => {
      active = false
    }
  }, [loadAttempt])
  useEffect(() => {
    let active = true
    request<ActorLibrary>('actors').then(
      (data) => {
        if (active) setLibrary(data)
      },
      (e) => {
        if (active) warn(errorText(e))
      },
    )
    return () => {
      active = false
    }
  }, [])
  const { items = [], folders = [], revision = 0 } = library ?? {}
  const term = characterNameKey(query)
  const labels = useMemo(() => displayNames(items, distinguishNamesakes), [items, distinguishNamesakes])
  const shown = useMemo(
    () =>
      items.filter(
        (i) => (folder === '*' || folder === (i.folderId ?? '')) && matchesActor(i, labels.get(i.id), term),
      ),
    [items, folder, term, labels],
  )
  const active = selected === undefined ? shown[0] : items.find((i) => i.id === selected)
  const card = draft ?? active
  const changed = !!draft && actorChanged(active, draft)
  const dirty = changed || !!folderDraft
  useEffect(() => onDirty(dirty || !!busy), [dirty, busy, onDirty])
  const label =
    draft && draft.name !== active?.name
      ? displayNames([...items.filter((i) => i.id !== draft.id), draft], distinguishNamesakes).get(draft.id)
      : active && labels.get(active.id)
  const links = useMemo(() => (card && gallery ? profileAssets(card, gallery) : undefined), [card, gallery])
  if (!library) return <p className={error ? 'error' : 'empty'}>{error || t('vault.actor.opening')}</p>
  const { keywords, issue } = validateDraft(card, links)

  function reset() {
    warn('')
    notify('')
    setDraft(undefined)
    setFolderDraft(undefined)
    if (selected === '') select(undefined)
  }
  function refreshGallery() {
    setGallery(undefined)
    refresh((v) => v + 1)
  }
  function leave() {
    if (busy || (dirty && !confirm(t('vault.action.confirmDiscard')))) return false
    reset()
    show('profile')
    return true
  }
  function add(original?: ActorCard) {
    if (!leave()) return
    select('')
    setDraft(original ? duplicate(original) : newCard(folder === '*' ? null : folder || null))
    requestAnimationFrame(() => {
      nameInput.current?.focus()
      nameInput.current?.select()
    })
  }
  function edit(patch: Partial<ActorCard>) {
    if (!card) return
    warn('')
    notify('')
    select(active?.id ?? '')
    setDraft({ ...card, ...patch })
  }
  async function images(files: File[], addExpressions?: (urls: string[]) => void) {
    if (busy || !card || !files.length) return
    if (addExpressions && card.expressions.length + files.length > 100) {
      warn(t('vault.actor.expressionLimit'))
      return
    }
    const done = addExpressions ?? (([avatar]: string[]) => edit({ avatar }))
    const urls: string[] = []
    try {
      for (const file of files) {
        wait(t('vault.actor.addingImages', urls.length + 1, files.length))
        urls.push(await upload(file))
      }
      done(urls)
    } catch (e) {
      if (urls.length) done(urls)
      warn(errorText(e))
    } finally {
      wait('')
    }
  }
  async function save(next: ActorLibrary, message: string, scope: string, id?: string) {
    warn('')
    notify('')
    wait(t('common.saving'))
    try {
      setLibrary(await request<ActorLibrary>('actors', next))
      reset()
      search('')
      select(id)
      setFolder(scope)
      notify(message)
      if (!id) show('profile')
    } catch (e) {
      warn(errorText(e))
    } finally {
      wait('')
    }
  }
  function saveCard() {
    if (!changed || !draft || issue || !links || busy) return
    if (
      links.added.length &&
      (links.added.length > 1 || active?.description === draft.description) &&
      !confirm(t('vault.actor.confirmLinkImages', links.added.length))
    )
      return
    const next = {
      ...draft,
      name: draft.name.trim(),
      keywords: [...new Set(keywords)],
      speakerAliases: cleanAliases(draft.speakerAliases),
      assets: links.assets.length ? links.assets : undefined,
    }
    const updated = active ? items.map((i) => (i === active ? next : i)) : [...items, next]
    void save(
      { revision, folders, items: updated },
      t('vault.actor.saved'),
      folder === '*' ? '*' : (next.folderId ?? ''),
      next.id,
    )
  }
  function remove() {
    if (!active || !confirm(t('vault.actor.confirmDeleteSource', labels.get(active.id)))) return
    void save(
      { revision, folders, items: items.filter((i) => i !== active) },
      t('vault.actor.sourceDeleted'),
      folder,
    )
  }
  function saveFolder(draft: { id?: string; name: string }) {
    const next = { id: draft.id ?? crypto.randomUUID(), name: draft.name.trim() }
    const updated = draft.id ? folders.map((f) => (f.id === draft.id ? next : f)) : [...folders, next]
    void save({ revision, items, folders: updated }, t('vault.folder.saved'), next.id)
  }
  function dropFolder(id: string) {
    void save(
      {
        revision,
        items: items.map((i) => (i.folderId === id ? { ...i, folderId: null } : i)),
        folders: folders.filter((f) => f.id !== id),
      },
      t('vault.actor.folderDeleted'),
      '',
    )
  }

  return (
    <fieldset
      className="vault av-library"
      disabled={!!busy}
      onKeyDown={(e) => {
        if (
          (e.ctrlKey || e.metaKey) &&
          e.key.toLowerCase() === 's' &&
          !e.nativeEvent.isComposing &&
          !document.querySelector('dialog[open]')
        ) {
          e.preventDefault()
          saveCard()
        }
      }}
    >
      <div className="vault-grid">
        <VaultIndex
          label={t('common.character')}
          placeholder={t('vault.actor.searchPlaceholder')}
          {...{ index, items, folders, add, dirty, leave, reset, saveFolder, dropFolder, error }}
        >
          {shown.map((item) => (
            <button
              key={item.id}
              type="button"
              className="vault-row"
              aria-pressed={item === active}
              onClick={() => {
                if (leave()) select(item.id)
              }}
            >
              <Portrait card={item} />
              <span>
                <strong>
                  <CharacterLabel name={item.name} label={labels.get(item.id)} />
                </strong>
                <small>
                  v{item.version} · {item.always ? t('library.alwaysInclude') : t('common.keywords')}
                  {item.assets?.length || item.expressions.length
                    ? t('vault.actor.imageCount', (item.assets?.length ?? 0) + item.expressions.length)
                    : ''}
                </small>
              </span>
            </button>
          ))}
          {!shown.length && (
            <small>{items.length ? t('vault.actor.noMatches') : t('vault.actor.empty')}</small>
          )}
        </VaultIndex>
        <fieldset key={card?.id ?? 'empty'} className="stack vault-form" disabled={!!folderDraft}>
          {card ? (
            <>
              <div className="row">
                <h3>{active ? t('vault.actor.edit') : t('vault.actor.create')}</h3>
                {active && <span className="vault-badge">{t('vault.actor.version', active.version)}</span>}
                {changed && <small>{t('common.editing')}</small>}
                <span className="spacer" />
                {active && (
                  <>
                    <button
                      type="button"
                      className="icon"
                      title={t('vault.item.duplicate')}
                      aria-label={t('vault.item.duplicate')}
                      onClick={() => add(active)}
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      title={t('vault.actor.deleteSource')}
                      aria-label={t('character.delete')}
                      disabled={changed}
                      onClick={remove}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>
              <ActorIdentity {...{ card, folders, nameInput, label, edit, images }} />
              <div className="av-tabs" role="group" aria-label={t('vault.actor.editor')}>
                {(Object.keys(sections) as Section[]).map((key) => (
                  <button key={key} type="button" aria-pressed={key === tab} onClick={() => show(key)}>
                    {t(sections[key])}
                    {key === 'expressions' && !!card.expressions.length && ' ' + card.expressions.length}
                  </button>
                ))}
              </div>
              <div className={tab === 'profile' ? 'av-content av-profile' : 'av-content'}>
                <div className="stack">
                  {tab === 'profile' ? (
                    <MarkdownEditor card={card} edit={edit} refresh={refreshGallery} />
                  ) : tab === 'expressions' ? (
                    <Expressions key={card.id} card={card} edit={edit} images={images} />
                  ) : (
                    <ActorPreview card={card} assets={links?.assets ?? card.assets ?? []} label={label} />
                  )}
                </div>
                <div className="stack">
                  {!!galleryError && (
                    <div className="row error" role="alert">
                      {galleryError}
                      <button type="button" className="secondary" onClick={refreshGallery}>
                        {t('vault.actor.refreshImages')}
                      </button>
                    </div>
                  )}
                  {links && tab !== 'expressions' && (
                    <AssetReview links={links} edit={edit} dirty={changed} />
                  )}
                  {tab === 'profile' && <ProfileOptions key={card.id} card={card} edit={edit} />}
                </div>
              </div>
              <small>{t('vault.actor.copyHint')}</small>
            </>
          ) : (
            <div className="av-empty">
              <UsersRound size={26} />
              <h3>{t('vault.actorWelcome.title')}</h3>
              <p className="hint">{t('vault.actorWelcome.description')}</p>
              <button className="primary" type="button" onClick={() => add()}>
                {t('vault.actorWelcome.create')}
              </button>
            </div>
          )}
          <div className="row vault-buttons av-save">
            {error && !folderDraft ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : (
              <small role="status">{busy || notice || (changed && issue)}</small>
            )}
            {card && (
              <>
                <button type="button" disabled={!changed} className="secondary" onClick={reset}>
                  {t('common.cancel')}
                </button>
                <button
                  type="button"
                  disabled={!changed || !!issue}
                  className="primary"
                  onClick={saveCard}
                  title={t('vault.actor.saveShortcut')}
                >
                  <Check size={16} />
                  {t('common.save')}
                </button>
              </>
            )}
          </div>
        </fieldset>
      </div>
    </fieldset>
  )
}
