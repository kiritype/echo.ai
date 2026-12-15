import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, ImagePlus, Images, RefreshCw, Trash2, UserRound, UsersRound, X } from 'lucide-react'
import {
  actorProfile,
  actorWarnings,
  renderSelf,
  type ActorCard,
  type ActorLibrary,
  type Expression,
} from '../actors.ts'
import { characterNameKey } from '../shared.ts'
import { galleryKey, resolveAssets, type AssetBinding, type Gallery } from '../gallery.ts'
import { blank, errorText, request } from './api.ts'
import { GalleryPicker } from './Gallery.tsx'
import { RichText } from './RichText.tsx'
import { Picker, upload } from './EditorFiles.tsx'
import { useVaultIndex, VaultIndex } from './Vault.tsx'
import './character-images.css'
import './actor-library.css'

type Edit = (patch: Partial<ActorCard>) => void
type Upload = (files: File[], done: (urls: string[]) => void) => Promise<void>

function newCard(folderId: string | null): ActorCard {
  return {
    id: crypto.randomUUID(),
    version: 1,
    folderId,
    name: '',
    avatar: '',
    description: '',
    appearance: '',
    personality: '',
    speech: '',
    examples: '',
    keywords: [],
    always: false,
    scanTurns: 3,
    includeOpening: false,
    expressions: [],
  }
}

function duplicate(card: ActorCard, items: ActorCard[]): ActorCard {
  const taken = new Set(items.map((i) => characterNameKey(i.name)))
  let name = card.name
  for (let i = 1; taken.has(characterNameKey(name)); i++) {
    const suffix = i === 1 ? ' 사본' : ' 사본 ' + i
    name = card.name.slice(0, 100 - suffix.length).replace(/[\uD800-\uDBFF]$/, '') + suffix
  }
  return {
    ...card,
    id: crypto.randomUUID(),
    version: 1,
    name,
    expressions: card.expressions.map((e) => ({ ...e, id: crypto.randomUUID() })),
  }
}

function Portrait({ card }: { card: ActorCard }) {
  return card.avatar ? (
    <img className="vault-photo" src={card.avatar} alt="" loading="lazy" />
  ) : (
    <span className="vault-photo" aria-hidden="true">
      {Array.from(card.name.trim())[0] || <UserRound />}
    </span>
  )
}

const traits = [
  ['appearance', '외형', '표정, 체형, 자주 입는 옷'],
  ['personality', '성격과 가치관', '선택의 기준, 장점과 약점'],
  ['speech', '말투와 습관', '상대에 따른 호칭, 자주 하는 행동'],
  ['examples', '대사 예시', '“지금도 늦지 않았어. 일단 가 보자.”'],
] as const

const markdownLimit = 70000

function profileAssets(card: ActorCard, gallery: Gallery) {
  const { assets, missing } = resolveAssets(actorProfile(card), gallery.items, card.assets)
  const prior = new Set(card.assets?.map((a) => galleryKey(a.path)))
  const current = new Map(assets.length ? gallery.items.map((i) => [galleryKey(i.path), i.url] as const) : [])
  const changed = assets.filter((a) => current.get(galleryKey(a.path)) !== a.url)
  const replacements = changed.filter((a) => current.has(galleryKey(a.path)))
  const added = assets.filter((a) => !prior.has(galleryKey(a.path)))
  return { assets, missing, changed, replacements, added, current }
}

type Links = ReturnType<typeof profileAssets>

function AssetReview({ links, edit, dirty }: { links: Links; edit: Edit; dirty: boolean }) {
  const [expanded, show] = useState(false)
  const { assets, missing, changed, replacements, added, current } = links
  if (!missing.length && !assets.length) return null
  const old = new Set(changed.map((item) => item.path))
  const fresh = new Set(added.map((item) => item.path))
  function relink() {
    if (
      !confirm(
        `같은 경로에서 바뀐 이미지 ${replacements.length}장을 현재 파일로 교체할까요? 저장 전에는 취소할 수 있습니다.`,
      )
    )
      return
    edit({ assets: assets.map((item) => ({ ...item, url: current.get(galleryKey(item.path)) ?? item.url })) })
  }
  return (
    <details className="av-section av-assets" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <Images size={15} />
        이미지 경로
        <small>
          {assets.length}장{added.length > 0 && ` · 새 연결 ${added.length}장`}
          {changed.length > 0 && ` · 이전 파일 ${changed.length}장`}
          {missing.length > 0 && <strong> · 누락 {missing.length}개</strong>}
        </small>
      </summary>
      {expanded && (
        <div className="stack">
          {missing.length > 0 && (
            <div className="av-warning">
              <b>다음 경로에 이미지가 없습니다. 원문은 그대로 저장할 수 있습니다.</b>
              <div className="av-paths">
                {missing.map((path) => (
                  <code key={path}>{path}</code>
                ))}
              </div>
            </div>
          )}
          {changed.length > 0 && (
            <div className="row">
              <small>이동하거나 교체한 이미지는 기존 파일을 유지합니다.</small>
              {replacements.length > 0 && (
                <button className="secondary" type="button" onClick={relink}>
                  <RefreshCw size={14} /> 현재 파일로 다시 연결 · {replacements.length}장
                </button>
              )}
            </div>
          )}
          {added.length > 0 && (
            <div className="row">
              <small>
                저장하면 아래에 표시된 이미지를 연결합니다. 작품에 추가하면 작품 ZIP에 이 파일들이 포함됩니다.
              </small>
              {!dirty && (
                <button type="button" className="secondary" onClick={() => edit({ assets })}>
                  새 이미지 {added.length}장 연결
                </button>
              )}
            </div>
          )}
          {assets.length > 0 && (
            <div className="av-paths">
              {assets.map((item) => (
                <div key={item.path} className="av-path">
                  <img src={item.url} alt="" loading="lazy" />
                  <code>{item.path}</code>
                  <small>
                    {old.has(item.path) ? '이전 파일' : fresh.has(item.path) ? '새 연결' : '연결됨'}
                  </small>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </details>
  )
}

function MarkdownEditor({ card, edit, refresh }: { card: ActorCard; edit: Edit; refresh: () => void }) {
  const textarea = useRef<HTMLTextAreaElement>(null)
  const [picking, pick] = useState(false)
  const [error, report] = useState('')
  const length = card.description.length
  const tokens = Math.ceil(new TextEncoder().encode(actorProfile(card)).length / 3)
  function insert(markdown: string) {
    const el = textarea.current
    if (!el) return
    const start = el.selectionStart
    const next = el.value.slice(0, start) + markdown + el.value.slice(el.selectionEnd)
    if (next.length > markdownLimit) {
      report('이미지를 넣으면 70,000자를 초과합니다. 내용을 조금 줄여 주세요.')
      return
    }
    report('')
    edit({ description: next })
    requestAnimationFrame(() => {
      const cursor = start + markdown.length
      el.focus()
      el.setSelectionRange(cursor, cursor)
    })
  }
  return (
    <>
      <div className="av-paper">
        <div className="av-toolbar row">
          <label htmlFor="av-markdown">마크다운</label>
          <span className="spacer" />
          <button type="button" title="그림이나 폴더 양식을 커서 위치에 삽입" onClick={() => pick(true)}>
            <ImagePlus size={16} /> 이미지 삽입
          </button>
        </div>
        <textarea
          id="av-markdown"
          ref={textarea}
          value={card.description}
          rows={11}
          spellCheck={false}
          placeholder={
            '캐릭터 설정을 붙여넣거나 자유롭게 적어 보세요.\n\n## 외모\n짧은 은발에 둥근 안경을 쓴다.\n\n## 성격\n말수가 적지만 낯선 소리에는 귀를 기울인다.\n\n미소 지을 때 ![](/images/이슬/1/미소.png)'
          }
          onChange={(e) => {
            report('')
            edit({ description: e.target.value })
          }}
        />
        <div className="av-meters row">
          <small>{'{{self}} 캐릭터 이름 · {{user}} 사용자 이름'}</small>
          <small>
            {length.toLocaleString()}자 · 약 {tokens.toLocaleString()}토큰
          </small>
        </div>
      </div>
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
      {picking && (
        <GalleryPicker
          onPick={insert}
          close={() => {
            pick(false)
            refresh()
          }}
        />
      )}
    </>
  )
}

function ProfileOptions({ card, edit }: { card: ActorCard; edit: Edit }) {
  return (
    <>
      <details className="av-section">
        <summary>
          추가 프로필 <small>{traits.filter(([key]) => card[key].trim()).length || '선택'}</small>
        </summary>
        <div className="stack">
          <small>작성한 항목은 마크다운 본문 뒤에 붙습니다. 같은 설정을 두 번 적지 않아도 됩니다.</small>
          <div className="fields">
            {traits.map(([key, label, placeholder]) => (
              <label className="field" key={key}>
                {label}
                <textarea
                  rows={2}
                  value={card[key]}
                  maxLength={4000}
                  placeholder={placeholder}
                  onChange={(e) => edit({ [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </div>
      </details>
      <details className="av-section">
        <summary>
          활성화 조건 <small>{card.always ? '항상 포함' : `이름·키워드 · 최근 ${card.scanTurns}턴`}</small>
        </summary>
        <div className="stack">
          <div className="fields">
            <label className="field">
              활성화 조건
              <select
                value={card.always ? 'always' : 'keyword'}
                onChange={(e) => edit({ always: e.target.value === 'always' })}
              >
                <option value="keyword">이름이나 키워드를 언급할 때</option>
                <option value="always">항상 포함</option>
              </select>
            </label>
            <label className="field">
              별명과 추가 키워드
              <input
                placeholder="쉼표로 구분"
                value={card.keywords.join(',')}
                onChange={(e) => edit({ keywords: e.target.value.split(',') })}
              />
            </label>
          </div>
          {!card.always && (
            <div className="row av-trigger">
              <label>
                검색 범위
                <select value={card.scanTurns} onChange={(e) => edit({ scanTurns: Number(e.target.value) })}>
                  {Array.from({ length: 20 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      최근 {i + 1}턴
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={card.includeOpening}
                  onChange={(e) => edit({ includeOpening: e.target.checked })}
                />
                첫 장면 포함
              </label>
            </div>
          )}
        </div>
      </details>
    </>
  )
}

function expressionLabel(e: Expression) {
  return [e.emotion.trim(), e.outfit.trim()].filter(Boolean).join(' · ')
}

function Expressions({ card, edit, images }: { card: ActorCard; edit: Edit; images: Upload }) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const [selected, select] = useState('')
  const { expressions } = card
  const current = expressions.find((e) => e.id === selected) ?? expressions[0]
  function change(patch: Partial<Expression>) {
    edit({ expressions: expressions.map((e) => (e === current ? { ...e, ...patch } : e)) })
  }
  function add(files: File[]) {
    if (!files.length || input.current?.matches(':disabled')) return
    void images(files, (urls) => {
      // File names can contain private text. Only user-authored labels go to the model.
      const added = urls.map((url) => ({
        id: crypto.randomUUID(),
        url,
        emotion: '',
        outfit: '',
        description: '',
      }))
      edit({ expressions: [...expressions, ...added] })
      select(added[0].id)
    })
  }
  return (
    <div className="character-images">
      <input
        ref={input}
        hidden
        multiple
        type="file"
        accept="image/png,image/jpeg,image/webp,image/avif,image/gif"
        aria-label="표정 이미지 선택"
        onChange={(e) => {
          add(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      <button
        type="button"
        className="ci-drop"
        data-dragging={dragging}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            drag(true)
          }
        }}
        onDragLeave={() => drag(false)}
        onDrop={(e) => {
          e.preventDefault()
          drag(false)
          add(Array.from(e.dataTransfer.files))
        }}
      >
        <ImagePlus size={20} />
        <span>
          {dragging ? '여기에 놓으세요' : '표정 이미지 추가'}
          <small>여러 장을 선택하거나 끌어 놓으세요. 한 장당 최대 10MB · {expressions.length}/100장</small>
        </span>
      </button>
      {current && (
        <>
          <div className="ci-thumbnails">
            {expressions.map((image, i) => {
              const label = expressionLabel(image) || '이름 필요'
              return (
                <button
                  type="button"
                  key={image.id}
                  aria-label={`표정 ${i + 1} · ${label}`}
                  title={label}
                  aria-pressed={image === current}
                  onClick={() => select(image.id)}
                >
                  <img src={image.url} alt="" loading="lazy" />
                  <span>{label}</span>
                  {image === current && <Check size={16} />}
                </button>
              )
            })}
          </div>
          <div className="ci-edit">
            <img className="ci-preview" src={current.url} alt={expressionLabel(current) || '선택한 표정'} />
            <div className="fields">
              <label className="field">
                표정
                <input
                  value={current.emotion}
                  maxLength={60}
                  placeholder="미소"
                  onChange={(e) => change({ emotion: e.target.value })}
                />
              </label>
              <label className="field">
                의상
                <input
                  value={current.outfit}
                  maxLength={60}
                  placeholder="교복"
                  onChange={(e) => change({ outfit: e.target.value })}
                />
              </label>
            </div>
            <label className="field ci-hint">
              이미지를 사용할 상황
              <textarea
                rows={3}
                value={current.description}
                maxLength={500}
                placeholder="오랜 친구를 만나 반갑게 인사할 때"
                onChange={(e) => change({ description: e.target.value })}
              />
            </label>
          </div>
          <div className="ci-actions">
            <button
              type="button"
              onClick={() => {
                if (confirm('이 표정 이미지를 원본에서 뺄까요? 이미 추가한 작품과 채팅방에는 남습니다.'))
                  edit({ expressions: expressions.filter((e) => e !== current) })
              }}
            >
              <Trash2 size={15} />
              표정 삭제
            </button>
            <button
              type="button"
              className="secondary"
              disabled={card.avatar === current.url}
              onClick={() => edit({ avatar: current.url })}
            >
              {card.avatar === current.url ? '현재 프로필 사진' : '프로필 사진으로'}
            </button>
          </div>
        </>
      )}
      <small>
        이미지마다 표정이나 의상을 적어 주세요. 모델에는 이미지 파일을 전송하지 않고, 작품의 출력 형식에 맞을
        때 참조키와 설명을 전달합니다.
      </small>
    </div>
  )
}

function Preview({ card, assets }: { card: ActorCard; assets: AssetBinding[] }) {
  const name = card.name.trim() || '이름 미정'
  const profile = renderSelf(actorProfile(card), name)
  const tokens = Math.ceil(new TextEncoder().encode(profile).length / 3)
  const warnings = actorWarnings(card)
  const bot = useMemo(() => ({ ...blank(), assets }), [assets])
  return (
    <>
      <div className="row">
        <strong>{name}</strong>
        <small>
          약 {tokens.toLocaleString()}토큰 · {card.always ? '항상 포함' : `최근 ${card.scanTurns}턴에서 검색`}
        </small>
      </div>
      <div className="av-paper av-preview">
        {profile ? (
          <RichText content={profile} bot={bot} dialogue={false} />
        ) : (
          <small>작성한 설정이 없습니다.</small>
        )}
      </div>
      {warnings.map((warning) => (
        <p className="ai-caution av-warning" key={warning}>
          {warning}
        </p>
      ))}
      {!!card.expressions.length && (
        <>
          <strong>표정과 상황</strong>
          {card.expressions.map((image) => (
            <div className="av-example" key={image.id}>
              <img className="vault-photo" src={image.url} alt="" loading="lazy" />
              <div>
                <b>{expressionLabel(image) || '이름 필요'}</b>
                <small>{image.description}</small>
              </div>
            </div>
          ))}
        </>
      )}
      <small>
        추가할 때 작품과 이름, 키워드, 지침이 겹치는지 확인하세요. 현재 대화에 실제로 들어갈 내용은 채팅방의
        컨텍스트에서 볼 수 있습니다.
      </small>
    </>
  )
}

const sections = { profile: '편집', preview: '미리보기', expressions: '표정 이미지' }
type Section = keyof typeof sections

export function ActorLibraryPanel({ onDirty }: { onDirty: (dirty: boolean) => void }) {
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
  const shown = useMemo(
    () =>
      items.filter(
        (i) =>
          (folder === '*' || folder === (i.folderId ?? '')) &&
          (!term || [i.name, ...i.keywords, actorProfile(i)].some((s) => characterNameKey(s).includes(term))),
      ),
    [items, folder, term],
  )
  const active = selected === undefined ? shown[0] : items.find((i) => i.id === selected)
  const card = draft ?? active
  const links = useMemo(() => (card && gallery ? profileAssets(card, gallery) : undefined), [card, gallery])
  if (!library) return <p className={error ? 'error' : 'empty'}>{error || '캐릭터를 여는 중…'}</p>
  const keywords = card?.keywords.map((k) => k.trim()).filter(Boolean) ?? []
  const missing = card?.expressions.findIndex((e) => !expressionLabel(e)) ?? -1
  const issue = !card?.name.trim()
    ? '캐릭터 이름을 입력하세요.'
    : card.description.length > markdownLimit
      ? '마크다운을 70,000자 이내로 줄여 주세요.'
      : !links
        ? '이미지 목록을 확인해 주세요.'
        : keywords.length > 50 || keywords.some((k) => k.length > 100)
          ? '키워드는 각 100자, 최대 50개까지 입력하세요.'
          : missing >= 0
            ? `${missing + 1}번째 이미지에 표정이나 의상을 입력하세요.`
            : ''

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
    setDraft(original ? duplicate(original, items) : newCard(folder === '*' ? null : folder || null))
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
    if (!active || !confirm(`‘${active.name}’ 원본을 삭제할까요? 작품과 채팅방의 사본은 유지됩니다.`)) return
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
                <strong>{item.name}</strong>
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
              <div className="av-identity vault-profile">
                <Portrait card={card} />
                <div className="stack">
                  <div className="fields">
                    <label className="field">
                      이름
                      <input
                        ref={nameInput}
                        value={card.name}
                        maxLength={100}
                        onChange={(e) => edit({ name: e.target.value })}
                        placeholder="캐릭터 이름"
                      />
                    </label>
                    <label className="field">
                      폴더
                      <select
                        value={card.folderId ?? ''}
                        onChange={(e) => edit({ folderId: e.target.value || null })}
                      >
                        <option value="">미분류</option>
                        {folders.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.name}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div className="row">
                    <Picker label="사진 선택" pick={(file) => images([file])} />
                    {card.avatar && (
                      <button
                        type="button"
                        className="icon"
                        aria-label="사진 지우기"
                        onClick={() => edit({ avatar: '' })}
                      >
                        <X size={15} />
                      </button>
                    )}
                  </div>
                </div>
              </div>
              <div className="av-tabs" role="group" aria-label="캐릭터 편집 화면">
                {(Object.keys(sections) as Section[]).map((key) => (
                  <button key={key} type="button" aria-pressed={key === tab} onClick={() => show(key)}>
                    {sections[key]}
                    {key === 'expressions' && !!card.expressions.length && ' ' + card.expressions.length}
                  </button>
                ))}
              </div>
              {tab === 'profile' ? (
                <MarkdownEditor card={card} edit={edit} refresh={refreshGallery} />
              ) : tab === 'expressions' ? (
                <Expressions key={card.id} card={card} edit={edit} images={images} />
              ) : (
                <Preview card={card} assets={links?.assets ?? card.assets ?? []} />
              )}
              {!!galleryError && (
                <div className="row error" role="alert">
                  {galleryError}
                  <button type="button" className="secondary" onClick={refreshGallery}>
                    이미지 다시 읽기
                  </button>
                </div>
              )}
              {links && tab !== 'expressions' && <AssetReview links={links} edit={edit} dirty={!!draft} />}
              {tab === 'profile' && <ProfileOptions card={card} edit={edit} />}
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
