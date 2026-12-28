import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readdirSync, renameSync, rmSync, unlinkSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Store } from '../storage/store.ts'
import { jobJournalSchema } from '../chat/jobJournal.ts'
import { upgradeBackupName } from '../storage/database.ts'
import type { Settings } from '../../shared/types.ts'
import { isUploadUrl } from '../../shared/works/gallery.ts'
import { forStorage } from '../models/connections.ts'
import { seal, openBox } from './cryptoBox.ts'
import { atomicFile, safeFile, type Profile } from './protection.ts'

export type Storage = { folder: string; profile: Profile; key?: Buffer; store: Store }
const database = 'echo.sqlite'
const protectedDB = database + '.enc'
const keyTable =
  'CREATE TABLE IF NOT EXISTS echo_credentials (id INTEGER PRIMARY KEY CHECK(id=1), value BLOB NOT NULL)'
export function freshMemory(root: string, profile: Profile): Storage {
  const store = new Store(new DatabaseSync(':memory:'))
  store.db.exec(keyTable)
  return { folder: root, profile, store }
}
function bindings(s: Settings) {
  const list = s.connections ?? [s.chat, s.memory]
  return list.map((c, i) => [s.connections?.[i].id ?? String(i), c.provider, c.baseUrl, c.apiKey])
}
export function storedKeys(s: Settings) {
  return bindings(s).filter((row) => row[3]).length
}
function writeCredentials(db: DatabaseSync, settings: Settings, key?: Buffer) {
  db.exec('DELETE FROM echo_credentials')
  if (!key || !storedKeys(settings)) return
  const plain = Buffer.from(JSON.stringify(bindings(settings)))
  try {
    db.prepare('INSERT INTO echo_credentials VALUES(1,?)').run(seal(key, plain, 'credentials'))
  } finally {
    plain.fill(0)
  }
}

function hydrate(store: Store, key?: Buffer) {
  const settings = forStorage(store.settings)
  store.settings = settings
  if (!key) return
  const saved = store.db.prepare('SELECT value FROM echo_credentials WHERE id=1').get()
  if (!saved) return
  const decrypted = openBox(key, saved.value as Uint8Array, 'credentials')
  try {
    const rows = JSON.parse(decrypted.toString()) as string[][]
    const matches = (id: string, c: Settings['chat'] | NonNullable<Settings['connections']>[number]) =>
      rows.find(
        ([rowId, provider, url]) => rowId === id && provider === c.provider && url === c.baseUrl,
      )?.[3] ?? ''
    for (const c of settings.connections ?? []) c.apiKey = matches(c.id, c)
    for (const [i, c] of [settings.chat, settings.memory].entries()) {
      c.apiKey = matches(settings.connections ? (c.connectionId ?? '') : String(i), c)
    }
  } finally {
    decrypted.fill(0)
  }
}

function encodedDatabase(db: DatabaseSync) {
  const data = db.serialize()
  // sqlite3_deserialize requires a standalone rollback-mode image, including committed WAL pages.
  data[18] = 1
  data[19] = 1
  return data
}
function check(db: DatabaseSync) {
  if (
    db.prepare('PRAGMA quick_check').get()?.quick_check !== 'ok' ||
    db.prepare('PRAGMA foreign_key_check').get()
  )
    throw Error('데이터베이스 무결성 검사에 실패했습니다.')
}
export function openMemory(path: string, key: Buffer) {
  const bytes = openBox(key, safeFile(path), protectedDB)
  const db = new DatabaseSync(':memory:')
  try {
    db.deserialize(bytes)
    db.exec('PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON')
    check(db)
    return db
  } catch (e) {
    db.close()
    throw e
  } finally {
    bytes.fill(0)
  }
}

function saveMemory(path: string, db: DatabaseSync, key: Buffer) {
  const raw = encodedDatabase(db)
  try {
    atomicFile(path, seal(key, raw, protectedDB))
  } finally {
    raw.fill(0)
  }
}

export function attachStorage(storage: Storage) {
  const { profile, key, store, folder } = storage
  const vault = profile.rememberKeys ? key : undefined
  store.onSettings = (settings) => writeCredentials(store.db, settings, vault)
  if (profile.encryptData) {
    const path = join(folder, protectedDB)
    store.onCommit = () => {
      try {
        saveMemory(path, store.db, key!)
      } catch {
        // Never acknowledge or retain an in-memory commit that could not reach disk.
        store.db.close()
        store.db = openMemory(path, key!)
        throw Error('암호화 자료를 저장하지 못했습니다. 디스크 여유 공간과 폴더 권한을 확인하세요.')
      }
    }
  }
}

export function loadStorage(root: string, profile: Profile, key?: Buffer): Storage {
  const folder = join(root, profile.folder)
  const db = profile.encryptData
    ? openMemory(join(folder, protectedDB), key!)
    : new DatabaseSync(join(folder, database))
  try {
    // Store only knows about SQLite's in-memory handle when data is protected.
    // Save the previous schema with the same key before persisting any changes.
    if (profile.encryptData) {
      const backup = upgradeBackupName(db)
      if (backup) {
        const raw = encodedDatabase(db)
        try {
          verifiedCopy(folder, backup, raw, key!)
        } finally {
          raw.fill(0)
        }
      }
    }
    const store = new Store(db, (state) => {
      db.exec(keyTable)
      hydrate(state, profile.rememberKeys ? key : undefined)
    })
    db.exec(jobJournalSchema)
    // An encrypted file needs to include any schema changes before the first write.
    if (profile.encryptData) saveMemory(join(folder, protectedDB), db, key!)
    const result = { folder, profile, key, store }
    attachStorage(result)
    return result
  } catch (e) {
    db.close()
    throw e
  }
}

// Only the app's own files participate. Don't traverse aliases or touch unrelated backups.
function assets(dir: string) {
  const names = readdirSync(dir).filter(
    (name) =>
      name === 'initial-library.json' || /^before-[\w-]+(?:\.sqlite|-initial-library\.json)$/.test(name),
  )
  for (const sub of ['uploads', 'widgets', 'illustrations']) {
    const folder = join(dir, sub)
    if (!existsSync(folder)) continue
    if (!lstatSync(folder).isDirectory()) throw Error('자료 폴더 연결을 확인하세요.')
    for (const name of readdirSync(folder)) {
      if (
        sub === 'uploads'
          ? isUploadUrl('/uploads/' + name) ||
            /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.pack$/.test(name)
          : sub === 'illustrations'
            ? /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}\.png$/.test(name)
            : /^[\da-f]{64}\.js$/.test(name)
      )
        names.push(sub + '/' + name)
    }
  }
  return names
}

export function hasLegacy(root: string, profile: Profile) {
  if (!profile.encryptData) return false
  try {
    const folders = [
      root,
      ...readdirSync(root)
        .filter((n) => /^(store-|\.stage-)[\da-f-]{36}$/.test(n) && n !== profile.folder)
        .map((n) => join(root, n)),
    ]
    return folders.some(
      (folder) =>
        !lstatSync(folder).isDirectory() ||
        existsSync(join(folder, database)) ||
        (!existsSync(join(folder, protectedDB)) &&
          (assets(folder).length > 0 || readdirSync(folder).some((n) => /\.sqlite(?:-wal)?$/.test(n)))),
    )
  } catch {
    return true
  }
}

function verifiedCopy(target: string, name: string, src: Uint8Array, key?: Buffer) {
  const path = join(target, name)
  mkdirSync(dirname(path), { recursive: true })
  atomicFile(path, key ? seal(key, src, name) : src)
  const verify = key ? openBox(key, safeFile(path), name) : safeFile(path)
  try {
    if (!verify.equals(src)) throw Error('자료 사본을 검증하지 못했습니다.')
  } finally {
    verify.fill(0)
  }
}

// Retired preview credentials are never loaded. Explicitly forgetting all keys
// or disabling persistence must still include the old encrypted record.
function forgetLegacyCredentials(db: DatabaseSync) {
  if (db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='echo_image_credentials'").get())
    db.exec('DELETE FROM echo_image_credentials')
}

export function updateCredentials(storage: Storage, settings: Settings, forget = false) {
  const { store, profile, key } = storage
  const vault = profile.rememberKeys ? key : undefined
  store.transaction(() => {
    writeCredentials(store.db, settings, vault)
    if (forget || !profile.rememberKeys) forgetLegacyCredentials(store.db)
    store.settings = settings
  })
}

// Prepare a separate generation. The active folder is only switched by the final profile rename.
// Nothing in the original generation is removed until the complete copy has reopened and verified.
export function convertStorage(root: string, current: Storage, profile: Profile, key?: Buffer) {
  const folder = join(root, profile.folder)
  const dir = current.folder
  const oldKey = current.profile.encryptData ? current.key : undefined
  const newKey = profile.encryptData ? key : undefined
  const files = assets(dir)
  if (folder === dir || existsSync(folder)) throw Error('새 저장 경로를 확인하세요.')
  const staging = join(root, '.stage-' + randomUUID())
  const marker = join(root, '.echo-setup')
  const first = !existsSync(join(root, 'security.json'))
  const old = current.store.db
  const fromFile = !!old.location()
  if (!oldKey) {
    // Refuse to migrate a database still open in another version of Echo.
    const mode = old.prepare('PRAGMA journal_mode=DELETE').get()?.journal_mode
    if (mode !== 'delete' && mode !== 'memory') throw Error('다른 Echo 서버를 종료하고 다시 시도하세요.')
  }
  mkdirSync(staging, { mode: 0o700 })
  let moved = false
  let next: Storage | undefined
  try {
    if (!oldKey && fromFile) old.exec('BEGIN EXCLUSIVE')
    const raw = encodedDatabase(old)
    try {
      if (fromFile || oldKey) {
        const backup = 'before-security-' + Date.now() + '-' + randomUUID() + '.sqlite'
        verifiedCopy(staging, backup, raw, newKey)
      }
      // Write credentials only under the new wrapping key.
      const copy = new DatabaseSync(':memory:')
      try {
        copy.deserialize(raw)
        copy.exec('PRAGMA temp_store=MEMORY; PRAGMA secure_delete=ON')
        writeCredentials(copy, current.store.settings, profile.rememberKeys ? key : undefined)
        if (!profile.rememberKeys) forgetLegacyCredentials(copy)
        check(copy)
        const updated = encodedDatabase(copy)
        try {
          verifiedCopy(staging, newKey ? protectedDB : database, updated, newKey)
        } finally {
          updated.fill(0)
        }
      } finally {
        copy.close()
      }
    } finally {
      raw.fill(0)
    }
    for (const name of files) {
      const input = safeFile(join(dir, name))
      const bytes = oldKey ? openBox(oldKey, input, name) : input
      try {
        verifiedCopy(staging, name, bytes, newKey)
      } finally {
        bytes.fill(0)
      }
    }
    if (first) atomicFile(marker, profile.folder)
    renameSync(staging, folder)
    moved = true
    next = loadStorage(root, profile, key)
    check(next.store.db)
    next.store.settings = current.store.settings
    atomicFile(join(root, 'security.json'), JSON.stringify(profile))
  } catch (e) {
    next?.store.db.close()
    if (old.isTransaction) old.exec('ROLLBACK')
    rmSync(moved ? folder : staging, { force: true, recursive: true })
    throw e
  }
  if (first)
    try {
      unlinkSync(marker)
    } catch {
      /* Already committed. The profile takes precedence. */
    }
  old.close()
  // Stale files are never read as active data. Surface cleanup errors separately.
  if (!oldKey && fromFile) files.push(database)
  if (oldKey) files.push(protectedDB)
  for (const name of files) {
    try {
      unlinkSync(join(dir, name))
    } catch {
      /* A read-only legacy file is reported by hasLegacy. */
    }
  }
  return next
}
