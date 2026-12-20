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
  if (!notes.length) return <small>상단의 유저노트 메뉴에서 자주 쓰는 지침을 추가할 수 있어요.</small>
  return (
    <div className="stack vault-pick">
      {(!!folders.length || notes.length > 5) && (
        <div className="row">
          <input
            type="search"
            aria-label="유저노트 검색"
            placeholder="제목, 내용 검색"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          {folders.length > 0 && (
            <select aria-label="노트 폴더 선택" value={folder} onChange={(e) => filter(e.target.value)}>
              <option value="*">전체 폴더</option>
              {folders.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name}
                </option>
              ))}
              <option value="">미분류</option>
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
                  <small>{existing.source?.version !== n.version ? ' · 새 버전' : ' · 이미 복사함'}</small>
                )}
              </span>
              <small>{folders.find((f) => f.id === n.folderId)?.name ?? '미분류'}</small>
              {order !== -1 && <b className="vault-badge">{order + 1}번째</b>}
            </label>
          )
        })}
        {!shown.length && <small>일치하는 유저노트가 없습니다.</small>}
      </div>
    </div>
  )
}
