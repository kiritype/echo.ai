import { t } from '../i18n/index.ts'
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
          {t('common.add')}
        </button>
      </div>
      <label className="vault-search">
        <Search size={16} />
        <input
          type="search"
          aria-label={t('vault.action.search', label)}
          placeholder={placeholder}
          value={query}
          onChange={(e) => {
            search(e.target.value)
            if (!dirty) select(undefined)
          }}
        />
      </label>
      <div className="vault-folders">
        {[{ id: '*', name: t('common.all') }, ...folders, { id: '', name: t('common.uncategorized') }].map(
          (f) => (
            <button
              type="button"
              key={f.id}
              aria-pressed={folder === f.id}
              onClick={() => chooseFolder(f.id)}
            >
              {f.id && f.id !== '*' && <Folder size={13} />}
              {f.name}
            </button>
          ),
        )}
        <button
          type="button"
          className="icon"
          title={t('vault.folder.add')}
          aria-label={t('vault.folder.add')}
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
            title={t('vault.folder.manage')}
            aria-label={t('vault.folder.manage')}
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
            {folderDraft.id ? t('vault.folder.rename') : t('vault.folder.add')}
            <input
              autoFocus
              value={folderDraft.name}
              maxLength={20}
              placeholder={t('vault.folder.name')}
              onChange={(e) => setFolderDraft({ ...folderDraft, name: e.target.value })}
            />
          </label>
          {folderDraft.id && (
            <small>
              {t('vault.folder.deleteImpact', items.filter((v) => v.folderId === folderDraft.id).length)}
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
                title={t('vault.folder.delete')}
                aria-label={t('vault.folder.delete')}
                className="icon"
                onClick={() => {
                  if (folderDraft.id && confirm(t('vault.folder.confirmDelete'))) dropFolder(folderDraft.id)
                }}
              >
                <Trash2 size={15} />
              </button>
            )}
            <span className="spacer" />
            <button type="button" className="secondary" onClick={reset}>
              {t('common.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!folderDraft.name.trim()}
              onClick={() => saveFolder(folderDraft)}
            >
              {folderDraft.id ? t('vault.action.change') : t('common.add')}
            </button>
          </div>
        </div>
      )}
      <div className="vault-rows">{children}</div>
    </section>
  )
}
