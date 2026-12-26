import { t } from '../../i18n/index.ts'
import { useState } from 'react'
import type { Prefs, Vault, VaultItem } from '../../../shared/types.ts'

function findText(item: VaultItem, query: string) {
  const key = query.trim().toLowerCase()
  return !key || [item.title, item.content, item.userName].some((t) => t.toLowerCase().includes(key))
}

export function NoteSelect({
  vault,
  ids,
  change,
  current = [],
}: {
  vault: Vault
  ids: string[]
  change: (ids: string[]) => void
  current?: Prefs['notes']
}) {
  const [query, search] = useState('')
  const [folder, filter] = useState('*')
  const notes = vault.items.filter((p) => p.kind === 'note')
  const folders = vault.folders.filter((f) => f.kind === 'note')
  const shown = notes.filter((n) => findText(n, query) && (folder === '*' || (n.folderId ?? '') === folder))
  if (!notes.length) return <small>{t('note.picker.addHint')}</small>
  return (
    <div className="stack vault-pick">
      {(!!folders.length || notes.length > 5) && (
        <div className="row">
          <input
            type="search"
            aria-label={t('note.picker.search')}
            placeholder={t('note.searchPlaceholder')}
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {folders.length > 0 && (
            <select
              aria-label={t('note.picker.folder')}
              value={folder}
              onChange={(e) => filter(e.target.value)}
            >
              <option value="*">{t('vault.actorPicker.allFolders')}</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
              <option value="">{t('common.uncategorized')}</option>
            </select>
          )}
        </div>
      )}
      <div className="vault-checks">
        {shown.map((n) => {
          const order = ids.indexOf(n.id)
          const existing = current.find((c) => c.source?.id === n.id)
          return (
            <label key={n.id}>
              <input
                type="checkbox"
                checked={order !== -1}
                onChange={() => change(order === -1 ? [...ids, n.id] : ids.filter((id) => id !== n.id))}
              />
              <span>
                {n.title}
                {existing && (
                  <small>
                    {existing.source?.version !== n.version
                      ? ' ' + t('note.picker.newerVersion')
                      : ' ' + t('note.picker.alreadyCopied')}
                  </small>
                )}
              </span>
              <small>{folders.find((f) => f.id === n.folderId)?.name ?? t('common.uncategorized')}</small>
              {order !== -1 && <b className="vault-badge">{t('note.picker.position', order + 1)}</b>}
            </label>
          )
        })}
        {!shown.length && <small>{t('note.picker.noMatches')}</small>}
      </div>
    </div>
  )
}
