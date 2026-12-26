import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  mkdtempDisposableSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import { openBox } from '../server/security/cryptoBox.ts'
import { defaults } from '../server/security/protection.ts'
import { convertStorage, loadStorage, updateCredentials } from '../server/security/secureStore.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'

function version(db: DatabaseSync) {
  return db.prepare('PRAGMA user_version').get()!.user_version
}

// Only the old, inactive data belongs in these tables. Recreate the distinct
// single-image and multi-image keys rather than changing the version alone.
function previousRoom(path: string, format: 3 | 4) {
  const store = new Store(path)
  const { db } = store
  try {
    const bot = { ...seeds[0], greeting: '' }
    const guest = {
      id: randomUUID(),
      name: '가람',
      avatar: '',
      description: '등대지기',
      portable: true,
    }
    store.saveBot(bot)
    const room = store.start(bot)
    const { id } = room
    store.savePrefs(room, room.title, {
      ...room.prefs,
      guestCharacters: [guest],
      externalImages: false,
    })
    store.replaceAfter(id, 0, [
      { role: 'user', content: '등대에 간다.' },
      { role: 'assistant', content: '가람이 문을 열었다.' },
    ])
    const current = store.room(id)
    const turn = current.messageIds![1]
    const relation = {
      id: randomUUID(),
      from: guest.name,
      fromId: guest.id,
      to: current.prefs.userName,
      label: '동료',
      detail: '',
    }
    const memory = {
      ...current.memory,
      summary: '등대에서 만났다.',
      relations: [relation],
    }
    store.saveMemory(current, { memory, processed: current.count }, '이전 기록', 'model')
    db.exec(`
      PRAGMA user_version=${format};
      UPDATE config SET body=json_set(body,
        '$.labs.namesakes',json('true'),'$.labs.illustrations',json('true'),
        '$.illustration',json('{"mode":"ai","positive":"fixture"}')) WHERE id=1;
      UPDATE rooms SET prefs=json_set(prefs,'$.illustrations',json('true'));
      CREATE TABLE scene_appearances (
        room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
        subject TEXT NOT NULL, name TEXT NOT NULL, tags TEXT NOT NULL,
        origin_turn TEXT REFERENCES turns(id) ON DELETE CASCADE, revision TEXT NOT NULL,
        PRIMARY KEY(room_id,subject)
      );
      CREATE TABLE scene_illustrations (
        turn_id TEXT NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
        image TEXT, width INTEGER, height INTEGER, prompt TEXT, request_id TEXT, error TEXT,
        ${format === 3 ? 'PRIMARY KEY(turn_id)' : 'scene_id TEXT PRIMARY KEY NOT NULL, ordinal INTEGER NOT NULL, UNIQUE(turn_id,ordinal)'}
      );
      CREATE TRIGGER invalidate_scene AFTER UPDATE OF content,role ON turns
        WHEN NEW.content IS NOT OLD.content OR NEW.role IS NOT OLD.role
        BEGIN DELETE FROM scene_illustrations WHERE turn_id=OLD.id; END;
    `)
    const image = randomUUID()
    db.prepare('INSERT INTO scene_appearances VALUES(?,?,?,?,?,?)').run(
      id,
      'cast:' + guest.id,
      guest.name,
      'silver hair',
      turn,
      randomUUID(),
    )
    if (format === 3) {
      db.prepare('INSERT INTO scene_illustrations(turn_id,image,prompt) VALUES(?,?,?)').run(
        turn,
        image,
        'light',
      )
    } else {
      db.exec(`CREATE TABLE scene_pixai_tasks (
        scene_id TEXT PRIMARY KEY NOT NULL REFERENCES scene_illustrations(scene_id) ON DELETE CASCADE,
        task_id TEXT NOT NULL, model TEXT NOT NULL, prompt TEXT NOT NULL
      )`)
      const add = db.prepare(
        'INSERT INTO scene_illustrations(turn_id,image,prompt,scene_id,ordinal) VALUES(?,?,?,?,?)',
      )
      add.run(turn, image, 'light', turn, 0)
      const waiting = randomUUID()
      add.run(turn, null, 'waiting', waiting, 1)
      db.prepare('INSERT INTO scene_pixai_tasks VALUES(?,?,?,?)').run(waiting, 'fixture', '1', 'waiting')
    }
    return { id, current, guest, memory, image, archived: archivedRows(db) }
  } finally {
    db.close()
  }
}

function archivedRows(db: DatabaseSync) {
  const tables = db
    .prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name GLOB 'scene_*' ORDER BY name")
    .all()
  return tables.map(({ name }) => [name, db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all()])
}

test('new rooms use the standard v3 database without retired tables', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  assert.equal(version(store.db), 3)
  assert.deepEqual(archivedRows(store.db), [])
})

for (const format of [3, 4] as const) {
  test(`v${format} keeps chat, people and archived media across saves, protection changes and restart`, (t) => {
    const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-legacy-room-'))
    t.after(() => temp.remove())
    const root = temp.path
    const old = previousRoom(join(root, 'echo.sqlite'), format)
    const file = 'illustrations/' + old.image + '.png'
    const bytes = Buffer.from('archived test image')
    mkdirSync(join(root, 'illustrations'))
    writeFileSync(join(root, file), bytes)
    function check(store: Store) {
      const room = store.room(old.id)
      assert.equal(version(store.db), format)
      assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), [])
      assert.deepEqual(archivedRows(store.db), old.archived)
      assert.deepEqual(room.messages, old.current.messages)
      assert.deepEqual(room.messageIds, old.current.messageIds)
      assert.deepEqual(room.prefs.guestCharacters, [old.guest])
      assert.equal(room.prefs.externalImages, false)
      assert.deepEqual(room.memory, old.memory)
      assert.equal(room.processed, room.count)
      assert.equal(store.settings.labs?.namesakes, true)
      assert.ok(!('illustration' in store.settings))
      assert.ok(!('illustrations' in (store.settings.labs ?? {})))
      assert.ok(!('illustrations' in room.prefs))
      return room
    }
    const plain = loadStorage(root, defaults)
    const profile = {
      ...defaults,
      mode: 'password' as const,
      encryptData: true,
      folder: 'store-' + randomUUID(),
    }
    const key = randomBytes(32)
    try {
      const room = check(plain.store)
      plain.store.savePrefs(room, room.title, {
        ...room.prefs,
        note: '방 메모',
      })
      plain.store.saveSettings({ ...plain.store.settings, interval: 6 })
      check(plain.store)
      assert.deepEqual(readFileSync(join(root, file)), bytes)
      assert.ok(!readdirSync(root).some((name) => name.startsWith('before-')))
      const protectedData = convertStorage(root, plain, profile, key)
      try {
        const saved = check(protectedData.store)
        assert.equal(saved.prefs.note, '방 메모')
        assert.equal(protectedData.store.settings.interval, 6)
        protectedData.store.savePrefs(saved, '바뀐 제목', saved.prefs)
      } finally {
        protectedData.store.db.close()
      }
    } finally {
      if (plain.store.db.isOpen) plain.store.db.close()
    }
    assert.equal(existsSync(join(root, file)), false)
    const encrypted = readFileSync(join(root, profile.folder, file))
    assert.deepEqual(openBox(key, encrypted, file), bytes)
    const reopened = loadStorage(root, profile, key)
    try {
      assert.equal(check(reopened.store).title, '바뀐 제목')
    } finally {
      reopened.store.db.close()
    }
  })
}

test('incompatible v4 and v5 add-on databases stay untouched', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-other-database-'))
  t.after(() => temp.remove())
  for (const format of [4, 5]) {
    const path = join(temp.path, format + '.sqlite')
    const old = previousRoom(path, format === 4 ? 3 : 4)
    const db = new DatabaseSync(path)
    try {
      db.exec('CREATE TABLE addon_installs (addon_id TEXT PRIMARY KEY); PRAGMA user_version=' + format)
      const before = db.serialize()
      assert.throws(() => new Store(db), /호환되지 않습니다|더 새로운 Echo/)
      assert.equal(version(db), format)
      assert.deepEqual(archivedRows(db), old.archived)
      assert.deepEqual(db.serialize(), before)
    } finally {
      db.close()
    }
  }
})

test('retired credential records stay inert until the user forgets keys or disables persistence', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-legacy-credentials-'))
  t.after(() => temp.remove())
  const path = join(temp.path, 'echo.sqlite')
  previousRoom(path, 4)
  const db = new DatabaseSync(path)
  try {
    // Opaque data that would fail if the retired credentials were still being loaded.
    db.exec(`CREATE TABLE echo_image_credentials (id INTEGER PRIMARY KEY, value BLOB NOT NULL);
      INSERT INTO echo_image_credentials VALUES(1,x'0102')`)
  } finally {
    db.close()
  }
  const profile = { ...defaults, mode: 'password' as const, rememberKeys: true }
  const storage = loadStorage(temp.path, profile, randomBytes(32))
  const { store } = storage
  try {
    const read = store.db.prepare('SELECT hex(value) AS value FROM echo_image_credentials')
    updateCredentials(storage, store.settings)
    assert.equal(read.get()?.value, '0102')
    updateCredentials(storage, store.settings, true)
    assert.equal(read.get(), undefined)
    store.db.exec("INSERT INTO echo_image_credentials VALUES(1,x'0304')")
    updateCredentials({ ...storage, profile: { ...profile, rememberKeys: false } }, store.settings)
    assert.equal(read.get(), undefined)
  } finally {
    store.db.close()
  }
})
