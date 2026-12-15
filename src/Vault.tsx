import { useEffect, useState, type ReactNode } from 'react'
import {
  ArrowUpRight,
  Check,
  Copy,
  Folder,
  FolderPlus,
  NotebookPen,
  Plus,
  Search,
  Settings2,
  Star,
  Trash2,
  UserRound,
  X,
} from 'lucide-react'
import type { Vault, VaultItem, VaultKind } from '../shared.ts'
import type { VaultCommand } from '../server/vault.ts'
import { request, errorText } from './api.ts'
import { Picker, upload } from './EditorFiles.tsx'
import { useVault } from './vaultData.ts'
import './vault.css'
export { RoomSetup } from './VaultCopies.tsx'

type Props = { kind: VaultKind; onChange: () => Promise<void>; onDirty?: (value: boolean) => void }
type Draft = Omit<VaultItem, 'id' | 'version'>
type Command<T> = T extends unknown ? Omit<T, 'revision'> : never

function Avatar({ item }: { item: Draft }) {
  return item.avatar ? (
    <img className="vault-photo" alt="" src={item.avatar} />
  ) : (
    <span className="vault-photo" aria-hidden="true">
      {item.kind === 'note' ? (
        <NotebookPen size={17} />
      ) : (
        Array.from(item.userName.trim())[0] || <UserRound />
      )}
    </span>
  )
}

export function useVaultIndex() {
  const [folder, setFolder] = useState('*')
  const [query, search] = useState('')
  const [selected, select] = useState<string>()
  const [folderDraft, setFolderDraft] = useState<{ id?: string; name: string }>()
  const [busy, wait] = useState('')
  const [notice, notify] = useState('')
  return {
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
  }
}

type IndexProps = {
  index: ReturnType<typeof useVaultIndex>
  label: string
  placeholder: string
  items: { folderId: string | null }[]
  folders: { id: string; name: string }[]
  add: () => void
  dirty: boolean
  leave: () => boolean
  reset: () => void
  saveFolder: (draft: { id?: string; name: string }) => void
  dropFolder: (id: string) => void
  error?: string
  children: ReactNode
}

export function VaultIndex({
  index,
  label,
  placeholder,
  items,
  folders,
  add,
  dirty,
  leave,
  reset,
  saveFolder,
  dropFolder,
  error,
  children,
}: IndexProps) {
  const { folder, setFolder, query, search, select, folderDraft, setFolderDraft } = index
  const filter = folders.find((f) => f.id === folder)
  function chooseFolder(id: string) {
    if (!leave()) return
    setFolder(id)
    search('')
    select(undefined)
  }
  return (
    <section className="stack vault-index">
      <div className="row">
        <h3>
          {label} <small>{items.length}</small>
        </h3>
        <span className="spacer" />
        <button type="button" className="primary" onClick={() => add()}>
          <Plus size={15} />
          추가
        </button>
      </div>
      <label className="vault-search">
        <Search size={16} />
        <input
          type="search"
          aria-label={label + ' 검색'}
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            if (!dirty) select(undefined)
          }}
        />
      </label>
      <div className="vault-folders">
        {[{ id: '*', name: '전체' }, ...folders, { id: '', name: '미분류' }].map((f) => (
          <button type="button" key={f.id} aria-pressed={folder === f.id} onClick={() => chooseFolder(f.id)}>
            {f.id && f.id !== '*' && <Folder size={13} />}
            {f.name}
          </button>
        ))}
        <button
          type="button"
          className="icon"
          title="폴더 추가"
          aria-label="폴더 추가"
          onClick={() => {
            if (leave()) setFolderDraft({ name: '' })
          }}
        >
          <FolderPlus size={16} />
        </button>
        {filter && (
          <button
            type="button"
            className="icon"
            title="선택 폴더 관리"
            aria-label="선택 폴더 관리"
            onClick={() => {
              if (leave()) setFolderDraft({ id: filter.id, name: filter.name })
            }}
          >
            <Settings2 size={16} />
          </button>
        )}
      </div>
      {folderDraft && (
        <div className="panel stack">
          <label className="field">
            {folderDraft.id ? '폴더 이름 변경' : '폴더 추가'}
            <input
              autoFocus
              value={folderDraft.name}
              maxLength={20}
              placeholder="폴더 이름"
              onChange={(e) => setFolderDraft({ ...folderDraft, name: e.target.value })}
            />
          </label>
          {folderDraft.id && (
            <small>
              삭제하면 이 폴더의 항목 {items.filter((v) => v.folderId === folderDraft.id).length}개를 미분류로
              옮깁니다.
            </small>
          )}
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          <div className="row">
            {folderDraft.id && (
              <button
                type="button"
                title="폴더 삭제"
                aria-label="폴더 삭제"
                className="icon"
                onClick={() => {
                  if (folderDraft.id && confirm('폴더를 삭제하고 항목은 미분류로 옮길까요?'))
                    dropFolder(folderDraft.id)
                }}
              >
                <Trash2 size={15} />
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="secondary" onClick={reset}>
              취소
            </button>
            <button
              type="button"
              className="primary"
              disabled={!folderDraft.name.trim()}
              onClick={() => saveFolder(folderDraft)}
            >
              {folderDraft.id ? '변경' : '추가'}
            </button>
          </div>
        </div>
      )}
      <div className="vault-rows">{children}</div>
    </section>
  )
}

export function VaultPanel({ kind, onChange, onDirty }: Props) {
  const { vault, setVault, error, warn } = useVault()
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
  const [draft, setDraft] = useState<Draft>()
  const [replacement, setReplacement] = useState<string>()
  const dirty = !!draft || !!folderDraft
  useEffect(() => {
    onDirty?.(dirty)
  }, [dirty, onDirty])
  if (!vault) return <p className={error ? 'error' : 'hint'}>{error || '보관함을 여는 중…'}</p>

  const persona = kind === 'persona'
  const label = persona ? '페르소나' : '유저노트'
  const items = vault.items.filter((item) => item.kind === kind)
  const folders = vault.folders.filter((f) => f.kind === kind)
  const filter = folders.find((f) => f.id === folder)
  const shown = items.filter(
    (item) =>
      (folder === '*' || (item.folderId ?? '') === folder) &&
      [item.userName, item.title, item.content].some((field) =>
        field.toLowerCase().includes(query.toLowerCase().trim()),
      ),
  )
  const active =
    selected === undefined
      ? (shown.find((item) => item.id === vault.primaryId) ?? shown[0])
      : items.find((item) => item.id === selected)
  const form = draft ?? active
  const isPrimary = active?.id === vault.primaryId
  const others = items.filter((item) => item !== active)
  const revision = vault.revision
  function reset() {
    warn('')
    notify('')
    setDraft(undefined)
    setFolderDraft(undefined)
    setReplacement(undefined)
  }
  function leave() {
    if (busy || (dirty && !confirm('저장하지 않은 변경 사항을 버릴까요?'))) return false
    reset()
    return true
  }
  function choose(id?: string) {
    if (leave()) select(id)
  }
  function add(original?: Draft) {
    if (!leave()) return
    select('')
    setDraft(
      original
        ? { ...original, title: original.title.slice(0, 97).replace(/[\uD800-\uDBFF]$/, '') + ' 사본' }
        : { kind, userName: '', avatar: '', title: '', content: '', folderId: filter?.id ?? null },
    )
  }
  function edit(patch: Partial<Draft>) {
    if (!form) return
    select(active?.id ?? '')
    warn('')
    notify('')
    setDraft({ ...form, ...patch })
  }
  async function image(file: File) {
    wait('사진을 올리는 중…')
    try {
      edit({ avatar: await upload(file) })
    } catch (e) {
      warn(errorText(e))
    } finally {
      wait('')
    }
  }
  async function save(command: Command<VaultCommand>) {
    warn('')
    notify('')
    wait('저장 중…')
    try {
      const result = await request<{ vault: Vault; id: string }>('vault', { ...command, revision })
      const { id, vault: next } = result
      setVault(next)
      reset()
      search('')
      if (command.op === 'folder' || command.op === 'dropFolder') {
        setFolder(command.op === 'folder' ? id : '')
        select(undefined)
        notify(
          command.op === 'folder' ? '폴더를 저장했습니다.' : '폴더를 삭제하고 항목을 미분류로 옮겼습니다.',
        )
      } else {
        select(command.op === 'remove' ? undefined : id)
        const entry = next.items.find((item) => item.id === id)
        if (folder !== '*' && entry) setFolder(entry.folderId ?? '')
        notify(
          command.op === 'primary'
            ? '새 채팅의 대표 페르소나를 변경했습니다.'
            : command.op === 'remove'
              ? '삭제했습니다. 기존 방의 사본은 유지됩니다.'
              : '저장했습니다. 기존 방의 사본은 유지됩니다.',
        )
        if (next.primaryId !== vault?.primaryId || id === next.primaryId) await onChange()
      }
    } catch (e) {
      warn(errorText(e))
    } finally {
      wait('')
    }
  }
  return (
    <fieldset className="vault" disabled={!!busy}>
      <div className="vault-grid">
        <VaultIndex
          {...{ index, label, folders, items, add, leave, reset, error }}
          dirty={dirty || replacement !== undefined}
          placeholder={persona ? '이름, 역할, 내용 검색' : '제목, 내용 검색'}
          saveFolder={(draft) => save({ op: 'folder', kind, ...draft })}
          dropFolder={(id) => save({ op: 'dropFolder', id })}
        >
          {shown.map((item) => (
            <button
              type="button"
              key={item.id}
              aria-pressed={item === active}
              className="vault-row"
              onClick={() => choose(item.id)}
            >
              <Avatar item={item} />
              <span>
                <strong>{persona ? item.userName : item.title}</strong>
                <small>{persona ? item.title : item.content || '내용 없음'}</small>
              </span>
              {item.id === vault.primaryId && <Star size={15} fill="currentColor" aria-label="대표" />}
            </button>
          ))}
          {!shown.length && (
            <small>{items.length ? '일치하는 항목이 없습니다.' : '첫 ' + label + '를 추가해 보세요.'}</small>
          )}
        </VaultIndex>
        <fieldset className="stack vault-form" disabled={!!folderDraft}>
          {!form ? (
            <div className="hint">목록에서 {label}를 선택하거나 추가하세요.</div>
          ) : (
            <>
              <div className="row">
                <h3>{active ? label + ' 편집' : '새 ' + label}</h3>
                <span className="spacer" />
                {active && replacement === undefined && (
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
                      title="삭제"
                      aria-label={label + ' 삭제'}
                      onClick={() => {
                        if (leave()) {
                          select(active.id)
                          setReplacement('')
                        }
                      }}
                    >
                      <Trash2 size={16} />
                    </button>
                  </>
                )}
              </div>
              {active && replacement !== undefined ? (
                <div className="stack panel">
                  <strong>‘{active.title}’ 삭제</strong>
                  {isPrimary && !others.length ? (
                    <p>마지막 페르소나입니다. 다른 페르소나를 먼저 추가하세요.</p>
                  ) : (
                    <>
                      {isPrimary && (
                        <label className="field">
                          다음 대표 페르소나
                          <select value={replacement} onChange={(e) => setReplacement(e.target.value)}>
                            <option value="">새 대표 선택</option>
                            {others.map((p) => (
                              <option key={p.id} value={p.id}>
                                {p.userName} · {p.title}
                              </option>
                            ))}
                          </select>
                        </label>
                      )}
                      <p>이미 대화에 복사한 내용은 유지됩니다.</p>
                    </>
                  )}
                  <div className="row">
                    <button type="button" className="secondary" onClick={reset}>
                      취소
                    </button>
                    {(!isPrimary || others.length > 0) && (
                      <button
                        type="button"
                        className="primary"
                        disabled={isPrimary && !replacement}
                        onClick={() =>
                          save({ op: 'remove', id: active.id, replacement: replacement || undefined })
                        }
                      >
                        삭제 확정
                      </button>
                    )}
                  </div>
                </div>
              ) : (
                <>
                  {persona && (
                    <div className="row vault-profile">
                      <Avatar item={form} />
                      <div className="stack">
                        <div className="row">
                          {isPrimary ? (
                            <strong className="vault-badge">
                              <Star size={14} fill="currentColor" />
                              대표 페르소나
                            </strong>
                          ) : (
                            <button
                              type="button"
                              className="secondary"
                              disabled={!active || !!draft}
                              onClick={() => active && save({ op: 'primary', id: active.id })}
                            >
                              <Star size={14} />
                              대표로 설정
                            </button>
                          )}
                          <small>새 방 기본값</small>
                        </div>
                        <div className="row">
                          <Picker label="사진 선택" pick={image} />
                          {form.avatar && (
                            <button
                              type="button"
                              className="icon"
                              title="이미지 지우기"
                              aria-label="이미지 지우기"
                              onClick={() => edit({ avatar: '' })}
                            >
                              <X size={16} />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  )}
                  <div className={persona ? 'fields' : 'stack'}>
                    {persona && (
                      <label className="field">
                        극중 이름
                        <input
                          placeholder="예시 · 서하"
                          maxLength={100}
                          value={form.userName}
                          onChange={(e) => edit({ userName: e.target.value })}
                        />
                      </label>
                    )}
                    <label className="field">
                      {persona ? '보관용 이름' : '노트 제목'}
                      <input
                        maxLength={100}
                        value={form.title}
                        placeholder={persona ? '예시 · 심야 방송 작가' : '노트 제목'}
                        onChange={(e) => edit({ title: e.target.value })}
                      />
                    </label>
                  </div>
                  <label className="field">
                    폴더
                    <select
                      value={form.folderId ?? ''}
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
                  <label className="field">
                    <span className="row">
                      {persona ? '인물 설명' : '노트 내용'}
                      <span className="spacer" />
                      <small>{form.content.length.toLocaleString()}자</small>
                    </span>
                    <textarea
                      value={form.content}
                      rows={persona ? 5 : 8}
                      maxLength={10000}
                      placeholder="모델에 전달할 내용"
                      onChange={(e) => edit({ content: e.target.value })}
                    />
                  </label>
                  <small>
                    {persona
                      ? '대화 모델에는 극중 이름과 설명만 전달합니다. 사진과 보관용 이름은 화면에만 표시됩니다.'
                      : '선택한 유저노트의 제목과 내용만 방에 복사합니다. 채팅방 전용 노트는 따로 유지됩니다.'}
                  </small>
                  <div className="row vault-buttons">
                    <button
                      type="button"
                      className="vault-preview-link"
                      onClick={() =>
                        window.dispatchEvent(new CustomEvent('echo-settings-tab', { detail: 'preview' }))
                      }
                    >
                      새 방 미리보기 <ArrowUpRight size={14} />
                    </button>
                    <span className="spacer" />
                    <button
                      type="button"
                      className="secondary"
                      disabled={!draft}
                      onClick={() => {
                        reset()
                        if (!active) select(undefined)
                      }}
                    >
                      취소
                    </button>
                    <button
                      type="button"
                      className="primary"
                      disabled={!draft || !form.title.trim() || (persona && !form.userName.trim())}
                      onClick={() => save({ ...form, op: 'save', id: active?.id })}
                    >
                      <Check size={16} />
                      저장
                    </button>
                  </div>
                </>
              )}
            </>
          )}
          {error && !folderDraft && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {(busy || notice) && <small role="status">{busy || notice}</small>}
        </fieldset>
      </div>
    </fieldset>
  )
}
