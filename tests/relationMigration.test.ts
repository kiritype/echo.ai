import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { mkdtempDisposableSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import type { MemorySnapshot } from '../shared/types.ts'
import { openBox, seal } from '../server/security/cryptoBox.ts'
import { defaults } from '../server/security/protection.ts'
import { relationTimeline } from '../server/memory/relations.ts'
import { loadStorage } from '../server/security/secureStore.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'

const bot = { ...seeds[0], id: randomUUID() }
const [lead, second] = bot.characters
const guest = { ...lead, id: randomUUID(), name: '윤슬', portable: true }

function previousDatabase(path: string) {
  const store = new Store(path)
  const { db } = store
  // An old ID used the same name as the second character. A name-only
  // relationship cannot tell us which one it originally described.
  store.saveBot({ ...bot, characters: [lead, { ...second, id: 'before' }] })
  store.saveBot(bot)
  const room = store.start(bot)
  store.savePrefs(room, room.title, { ...room.prefs, guestCharacters: [guest] })
  const row = { id: randomUUID(), from: lead.name, to: guest.name, label: '친구', detail: '' }
  const uncertain = { ...row, id: randomUUID(), from: second.name, to: room.prefs.userName }
  const memory = { ...room.memory, relations: [row, uncertain] }
  store.saveMemory(store.room(room.id), { memory, processed: 0 }, '이전 기록', 'model')
  db.exec(
    'ALTER TABLE relationships DROP COLUMN from_id; ALTER TABLE relationships DROP COLUMN to_id; PRAGMA user_version=2',
  )
  return { db, id: room.id, row, uncertain }
}

function checkV2(db: DatabaseSync, id: string) {
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 2)
  assert.equal(db.prepare('SELECT count(*) AS n FROM relationships WHERE room_id=?').get(id)?.n, 2)
  const columns = db.prepare('PRAGMA table_info(relationships)').all()
  assert.ok(!columns.some((c) => c.name === 'from_id'))
}

test('v2 snapshots and live edges bind unambiguous names before adding a namesake and branching', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-relation-id-'))
  const path = join(temp.path, 'echo.sqlite')
  const { db, id, row, uncertain } = previousDatabase(path)
  db.close()
  let store = new Store(path)
  t.after(() => {
    if (store.db.isOpen) store.db.close()
    temp.remove()
  })
  assert.equal(store.db.prepare('PRAGMA user_version').get()?.user_version, 3)
  const backups = () => readdirSync(temp.path).filter((file) => file.startsWith('before-relations-'))
  assert.equal(backups().length, 1)
  const backup = new DatabaseSync(join(temp.path, backups()[0]), { readOnly: true })
  try {
    checkV2(backup, id)
  } finally {
    backup.close()
  }
  const next = { ...bot, characters: [...bot.characters, { ...lead, id: randomUUID() }] }
  store.saveBot(next)
  const expected = [{ ...row, fromId: lead.id, toId: guest.id }, uncertain]
  const room = store.room(id)
  assert.deepEqual(room.memory.relations, expected)
  assert.deepEqual(store.history<MemorySnapshot>('room:' + id)[0].value.memory.relations, expected)
  assert.deepEqual(
    relationTimeline(store.db, id)
      .map((e) => e.current)
      .reverse(),
    expected,
  )
  store.saveMemory(room, { memory: { ...room.memory, summary: '새 요약' }, processed: 0 }, '수동 편집')
  assert.deepEqual(store.room(id).memory.relations, expected)
  store.saveMemory(store.room(id), { memory: { ...room.memory, relations: [] }, processed: 0 }, '제거')
  const history = store.history<MemorySnapshot>('room:' + id)
  store.saveMemory(store.room(id), history[1].value, '옛 관계 복원')
  assert.deepEqual(store.room(id).memory.relations, expected)
  const branch = store.create(next, store.room(id), room.count)
  assert.deepEqual(branch.memory.relations[0], { ...expected[0], id: branch.memory.relations[0].id })
  assert.notEqual(branch.memory.relations[0].id, row.id)
  store.db.close()
  store = new Store(path)
  assert.deepEqual(store.room(id).memory.relations, expected)
  assert.deepEqual(store.room(branch.id), branch)
  assert.equal(backups().length, 1)
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('encrypted v2 databases keep an authenticated v2 backup and reopen the upgraded v3 state', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-encrypted-relation-id-'))
  t.after(() => temp.remove())
  const { db, id, row } = previousDatabase(':memory:')
  const key = randomBytes(32)
  const name = 'echo.sqlite.enc'
  writeFileSync(join(temp.path, name), seal(key, db.serialize(), name))
  db.close()
  const profile = { ...defaults, mode: 'password' as const, encryptData: true }
  for (let i = 0; i < 2; i++) {
    const { store } = loadStorage(temp.path, profile, key)
    try {
      assert.equal(store.db.prepare('PRAGMA user_version').get()?.user_version, 3)
      assert.deepEqual(store.room(id).memory.relations[0], { ...row, fromId: lead.id, toId: guest.id })
    } finally {
      store.db.close()
    }
  }
  const files = readdirSync(temp.path)
  assert.equal(files.length, 2)
  const file = files.find((f) => f.startsWith('before-relations-'))!
  const sealed = readFileSync(join(temp.path, file))
  assert.ok(!sealed.includes('SQLite format 3'))
  const backup = new DatabaseSync(':memory:')
  try {
    backup.deserialize(openBox(key, sealed, file))
    checkV2(backup, id)
  } finally {
    backup.close()
  }
})

test('failure while migrating a room snapshot rolls the live relationship table back to v2', (t) => {
  const { db, id } = previousDatabase(':memory:')
  t.after(() => db.close())
  db.prepare('UPDATE versions SET value=? WHERE owner=? AND note=?').run('{', 'room:' + id, '이전 기록')
  assert.throws(() => new Store(db))
  checkV2(db, id)
})
