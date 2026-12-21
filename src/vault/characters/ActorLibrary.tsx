import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Trash2, UsersRound } from 'lucide-react'
import { actorProfile, type ActorCard, type ActorLibrary } from '../../../shared/characters/actors.ts'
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
import { duplicate, newCard, profileAssets, validateDraft } from './actorDraft.ts'
import { cleanAliases } from '../../../shared/chat/speakers.ts'

const sections = { profile: '편집', preview: '미리보기', expressions: '표정 이미지' }
type Section = keyof typeof sections

export function ActorLibraryPanel({ onDirty }: { onDirty: (dirty: boolean) => void }) {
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
  const dirty = !!draft || !!folderDraft
  const nameInput = useRef<HTMLInputElement>(null)
  useEffect(() => onDirty(dirty || !!busy), [dirty, busy, onDirty])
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
        (i) =>
          (folder === '*' || folder === (i.folderId ?? '')) &&
          (!term ||
            [i.name, labels.get(i.id) ?? '', ...i.keywords, actorProfile(i)].some((s) =>
              characterNameKey(s).includes(term),
            )),
      ),
    [items, folder, term, labels],
  )
  const active = selected === undefined ? shown[0] : items.find((i) => i.id === selected)
  const card = draft ?? active
  const label =
    draft && draft.name !== active?.name
      ? displayNames([...items.filter((i) => i.id !== draft.id), draft], distinguishNamesakes).get(draft.id)
      : active && labels.get(active.id)
  const links = useMemo(() => (card && gallery ? profileAssets(card, gallery) : undefined), [card, gallery])
  if (!library) return <p className={error ? 'error' : 'empty'}>{error || '캐릭터를 여는 중…'}</p>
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
    if (busy || (dirty && !confirm('저장하지 않은 변경 사항을 버릴까요?'))) return false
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
      warn('표정 이미지는 한 캐릭터에 최대 100장까지 추가할 수 있습니다.')
      return
    }
    const done = addExpressions ?? (([avatar]: string[]) => edit({ avatar }))
    const urls: string[] = []
    try {
      for (const file of files) {
        wait(`이미지 추가 중… ${urls.length + 1}/${files.length}`)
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
    wait('저장 중…')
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
    if (!draft || issue || !links || busy) return
    if (
      links.added.length &&
      (links.added.length > 1 || active?.description === draft.description) &&
      !confirm(
        `새 이미지 ${links.added.length}장을 연결할까요? 작품에 추가하면 해당 이미지가 작품 ZIP에 포함됩니다.`,
      )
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
      '저장했습니다. 기존 사본은 유지됩니다.',
      folder === '*' ? '*' : (next.folderId ?? ''),
      next.id,
    )
  }
  function remove() {
    if (
      !active ||
      !confirm(`‘${labels.get(active.id)}’ 원본을 삭제할까요? 작품과 채팅방의 사본은 유지됩니다.`)
    )
      return
    void save({ revision, folders, items: items.filter((i) => i !== active) }, '원본을 삭제했습니다.', folder)
  }
  function saveFolder(draft: { id?: string; name: string }) {
    const next = { id: draft.id ?? crypto.randomUUID(), name: draft.name.trim() }
    const updated = draft.id ? folders.map((f) => (f.id === draft.id ? next : f)) : [...folders, next]
    void save({ revision, items, folders: updated }, '폴더를 저장했습니다.', next.id)
  }
  function dropFolder(id: string) {
    void save(
      {
        revision,
        items: items.map((i) => (i.folderId === id ? { ...i, folderId: null } : i)),
        folders: folders.filter((f) => f.id !== id),
      },
      '폴더를 삭제하고 캐릭터를 미분류로 옮겼습니다.',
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
          label="캐릭터"
          placeholder="이름, 별명, 설정 검색"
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
                  v{item.version} · {item.always ? '항상 포함' : '키워드'}
                  {item.assets?.length || item.expressions.length
                    ? ` · 이미지 ${(item.assets?.length ?? 0) + item.expressions.length}장`
                    : ''}
                </small>
              </span>
            </button>
          ))}
          {!shown.length && (
            <small>{items.length ? '일치하는 캐릭터가 없습니다.' : '아직 등록한 캐릭터가 없습니다.'}</small>
          )}
        </VaultIndex>
        <fieldset key={card?.id ?? 'empty'} className="stack vault-form" disabled={!!folderDraft}>
          {card ? (
            <>
              <div className="row">
                <h3>{active ? '캐릭터 편집' : '새 캐릭터'}</h3>
                {active && <span className="vault-badge">원본 v{active.version}</span>}
                {draft && <small>수정 중</small>}
                <span className="spacer" />
                {active && (
                  <>
                    <button
                      type="button"
                      className="icon"
                      title="사본 만들기"
                      aria-label="사본 만들기"
                      onClick={() => add(active)}
                    >
                      <Copy size={16} />
                    </button>
                    <button
                      type="button"
                      className="icon"
                      title="원본 삭제"
                      aria-label="캐릭터 삭제"
                      disabled={!!draft}
                      onClick={remove}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>
              <ActorIdentity {...{ card, folders, nameInput, label, edit, images }} />
              <div className="av-tabs" role="group" aria-label="캐릭터 편집 화면">
                {(Object.keys(sections) as Section[]).map((key) => (
                  <button key={key} type="button" aria-pressed={key === tab} onClick={() => show(key)}>
                    {sections[key]}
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
                        이미지 다시 읽기
                      </button>
                    </div>
                  )}
                  {links && tab !== 'expressions' && (
                    <AssetReview links={links} edit={edit} dirty={!!draft} />
                  )}
                  {tab === 'profile' && <ProfileOptions key={card.id} card={card} edit={edit} />}
                </div>
              </div>
              <small>
                작품이나 채팅방의 등장인물에서 사본을 추가하세요. 원본을 바꿔도 기존 사본은 유지됩니다.
              </small>
            </>
          ) : (
            <div className="av-empty">
              <UsersRound size={26} />
              <h3>여러 이야기에서 만날 캐릭터</h3>
              <p className="hint">
                마크다운으로 캐릭터를 한 번 작성해 여러 작품과 채팅방에 추가하세요. 외모와 성격만 간단히 적고,
                이야기에 따라 달라지는 설정은 유저노트에 남겨도 됩니다.
              </p>
              <button className="primary" type="button" onClick={() => add()}>
                새 캐릭터 만들기
              </button>
            </div>
          )}
          <div className="row vault-buttons av-save">
            {error && !folderDraft ? (
              <p className="error" role="alert">
                {error}
              </p>
            ) : (
              <small role="status">{busy || notice || (draft && issue) || ''}</small>
            )}
            {card && (
              <>
                <button type="button" disabled={!draft} className="secondary" onClick={reset}>
                  취소
                </button>
                <button
                  type="button"
                  disabled={!draft || !!issue}
                  className="primary"
                  onClick={saveCard}
                  title="저장 (Ctrl+S)"
                >
                  <Check size={16} />
                  저장
                </button>
              </>
            )}
          </div>
        </fieldset>
      </div>
    </fieldset>
  )
}
