import { useState, type ReactNode } from 'react'
import { Folder, FolderPlus, Plus, Search, Settings2, Trash2 } from 'lucide-react'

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
