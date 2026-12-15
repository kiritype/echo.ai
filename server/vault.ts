import { randomUUID } from 'node:crypto'
import type { DatabaseSync } from 'node:sqlite'
import type { z } from 'zod'
import {
  characterNameKey,
  copyNote,
  copyPersona,
  type RoomSelection,
  type Settings,
  type Vault,
  type VaultItem,
} from '../shared.ts'
import type { vaultCommandSchema } from './schema.ts'

export type VaultCommand = z.infer<typeof vaultCommandSchema>

const fields = 'id,kind,folder_id AS folderId,title,content,user_name AS userName,avatar,version'
const stale = '보관함이 변경되었습니다. 창을 다시 열어 최신 항목을 확인하세요.'

function state(db: DatabaseSync) {
  return db.prepare('SELECT primary_id AS primaryId,revision FROM vault_state WHERE id=1').get() as Pick<
    Vault,
    'primaryId' | 'revision'
  >
}

function item(db: DatabaseSync, id: string, kind?: VaultItem['kind']) {
  const row = db.prepare('SELECT ' + fields + ' FROM vault_items WHERE id=?').get(id) as VaultItem | undefined
  if (!row || (kind && row.kind !== kind)) throw new Error('선택한 보관함 항목을 찾을 수 없습니다.')
  return row
}

export function readVault(db: DatabaseSync): Vault {
  return {
    ...state(db),
    folders: db.prepare('SELECT id,kind,name FROM vault_folders ORDER BY rowid').all() as Vault['folders'],
    items: db.prepare('SELECT ' + fields + ' FROM vault_items ORDER BY rowid').all() as VaultItem[],
  }
}

// Older clients edit the default role through settings. Keep the selected record in sync
// without ever looking up or modifying copies already stored in rooms.
export function syncProfile(db: DatabaseSync, { userName, persona }: Settings) {
  const info = state(db)
  if (!info) {
    const id = randomUUID()
    db.prepare("INSERT INTO vault_items(id,kind,title,content,user_name) VALUES(?,'persona',?,?,?)").run(
      id,
      userName,
      persona,
      userName,
    )
    db.prepare('INSERT INTO vault_state(id,primary_id) VALUES(1,?)').run(id)
  } else {
    const changed = db
      .prepare(
        'UPDATE vault_items SET user_name=?,content=?,version=version+1 WHERE id=? AND (user_name<>? OR content<>?)',
      )
      .run(userName, persona, info.primaryId, userName, persona)
    if (changed.changes) db.exec('UPDATE vault_state SET revision=revision+1')
  }
}

export function roomCopies(db: DatabaseSync, selection: RoomSelection) {
  const { primaryId, revision } = state(db)
  if (selection.vaultRevision !== undefined && revision !== selection.vaultRevision) throw new Error(stale)
  const selected = item(db, selection.personaId ?? primaryId, 'persona')
  const ids = selection.noteIds ?? []
  if (new Set(ids).size !== ids.length) throw new Error('중복된 유저노트입니다.')
  return { ...copyPersona(selected), notes: ids.map((id) => copyNote(item(db, id, 'note'))) }
}

// Caller wraps all operations (including a primary replacement) in one transaction.
export function changeVault(db: DatabaseSync, command: VaultCommand) {
  const { revision, primaryId } = state(db)
  if (revision !== command.revision) throw new Error(stale)
  const id = command.id ?? randomUUID()
  switch (command.op) {
    case 'folder': {
      const { name, kind } = command
      const key = characterNameKey(name)
      if (
        ['미분류', '전체', '*'].includes(key) ||
        db.prepare('SELECT 1 FROM vault_folders WHERE kind=? AND name_key=? AND id<>?').get(kind, key, id)
      )
        throw new Error('다른 폴더 이름을 입력하세요.')
      if (command.id) {
        const result = db
          .prepare('UPDATE vault_folders SET name=?,name_key=? WHERE id=? AND kind=?')
          .run(name, key, id, kind)
        if (!result.changes) throw new Error('폴더를 찾을 수 없습니다.')
      } else
        db.prepare('INSERT INTO vault_folders(id,kind,name,name_key) VALUES(?,?,?,?)').run(
          id,
          kind,
          name,
          key,
        )
      break
    }
    case 'dropFolder':
      if (!db.prepare('DELETE FROM vault_folders WHERE id=?').run(id).changes)
        throw new Error('폴더를 찾을 수 없습니다.')
      break
    case 'save': {
      const { kind, folderId, title, content, userName, avatar } = command
      if (kind === 'persona' && !userName) throw new Error('극중 이름을 입력하세요.')
      if (folderId && !db.prepare('SELECT 1 FROM vault_folders WHERE id=? AND kind=?').get(folderId, kind))
        throw new Error('선택한 폴더를 찾을 수 없습니다.')
      if (command.id) item(db, id, kind)
      db.prepare(
        `INSERT INTO vault_items(id,kind,folder_id,title,content,user_name,avatar) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(id) DO UPDATE SET folder_id=excluded.folder_id,title=excluded.title,
        content=excluded.content,user_name=excluded.user_name,avatar=excluded.avatar,version=version+1`,
      ).run(
        id,
        kind,
        folderId,
        title,
        content,
        kind === 'persona' ? userName : '',
        kind === 'persona' ? avatar : '',
      )
      break
    }
    case 'primary':
      item(db, id, 'persona')
      db.prepare('UPDATE vault_state SET primary_id=?').run(id)
      break
    case 'remove':
      item(db, id)
      if (id === primaryId) {
        if (!command.replacement || command.replacement === id)
          throw new Error('새 대표 페르소나를 먼저 선택하세요.')
        item(db, command.replacement, 'persona')
        db.prepare('UPDATE vault_state SET primary_id=?').run(command.replacement)
      }
      db.prepare('DELETE FROM vault_items WHERE id=?').run(id)
      break
  }
  db.exec('UPDATE vault_state SET revision=revision+1')
  return { id, vault: readVault(db) }
}
