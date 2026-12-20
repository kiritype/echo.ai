import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import test from 'node:test'
import type { Bot, Memory, MemorySnapshot, Turn } from '../shared/types.ts'
import { relationTimeline } from '../server/memory/relations.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { widgetKey } from '../shared/widgets/widgetKey.ts'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const story: Bot = { ...seeds[0], id: randomUUID(), sourceId: 'radio-original', greeting: '방송 시작' }
const messages: Turn[] = [
  { role: 'assistant', content: story.greeting },
  { role: 'user', content: '신청곡 있어요.' },
  { role: 'assistant', content: '어떤 노래인가요?' },
]

function checkKeys(db: DatabaseSync) {
  const rows = db
    .prepare(
      `
    SELECT id FROM bots UNION ALL SELECT id FROM rooms UNION ALL SELECT id FROM turns
    UNION ALL SELECT id FROM memories UNION ALL SELECT id FROM relationships
  `,
    )
    .all()
  for (const { id } of rows) assert.match(String(id), uuid)
  assert.equal(new Set(rows.map((row) => row.id)).size, rows.length)
  assert.equal(db.prepare('PRAGMA foreign_keys').get()?.foreign_keys, 1)
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
}

function turnIds(db: DatabaseSync, roomId: string) {
  return db
    .prepare('SELECT id FROM turns WHERE room_id=? ORDER BY position')
    .all(roomId)
    .map((t) => t.id)
}

function memoryIds(memory: Memory) {
  return [...memory.facts, ...memory.relations].map((entry) => entry.id)
}

test('room rows survive edits, and branch copies use distinct IDs consistently across all revisions', (t) => {
  const store = new Store(':memory:')
  const { db } = store
  t.after(() => db.close())
  store.saveBot(story)
  assert.equal(db.prepare('SELECT source_id FROM bots WHERE id=?').get(story.id)?.source_id, story.sourceId)
  const room = store.start(story)
  const fact = { id: randomUUID(), content: '새벽 방송', keywords: ['새벽', '방송'], pinned: true }
  const forgotten = { ...fact, id: randomUUID(), content: '지난 기록' }
  const edge = {
    id: randomUUID(),
    from: '이루나',
    fromId: 'lead',
    to: '여행자',
    label: '청취자',
    detail: '처음 만남',
  }
  const earlier: Memory = { summary: '첫 방송', facts: [fact, forgotten], relations: [edge] }
  store.saveMemory(room, { processed: 1, memory: earlier }, '첫 기록')
  store.replaceAfter(room.id, 1, messages.slice(1))
  const latest: Memory = {
    summary: '곡을 고르는 중',
    facts: [{ ...fact, id: randomUUID(), content: '신청곡', pinned: false }, fact],
    relations: [{ ...edge, label: '친구' }],
  }
  store.saveMemory(store.room(room.id), { processed: 3, memory: latest }, '다음 기록')
  const parent = store.room(room.id)
  assert.deepEqual(
    parent.messages.map((message) => ({ ...message })),
    messages,
  )
  assert.deepEqual(parent.memory, latest)
  assert.deepEqual([parent.parentId, parent.parentPosition], [null, null])
  const facts = db.prepare('SELECT * FROM memories WHERE room_id=? ORDER BY position').all(room.id)
  assert.deepEqual(
    facts.map((row) => [row.id, row.position, row.content, JSON.parse(String(row.keywords)), row.pinned]),
    latest.facts.map((f, i) => [f.id, i, f.content, f.keywords, Number(f.pinned)]),
  )
  const link = db.prepare('SELECT * FROM relationships WHERE room_id=?').get(room.id)
  assert.deepEqual(
    [link?.id, link?.from_name, link?.to_name, link?.label],
    [edge.id, edge.from, edge.to, '친구'],
  )
  const child = store.create(story, parent, 3)
  const info = store.library().rooms.find((r) => r.id === child.id)
  assert.deepEqual([info?.parentId, info?.parentPosition], [room.id, 3])
  assert.deepEqual(child.messages, parent.messages)
  const revisions = store.history<MemorySnapshot>('room:' + child.id)
  assert.deepEqual(revisions[0].value, { processed: 3, memory: child.memory })
  const old = revisions[1].value.memory
  assert.equal(old.facts[0].id, child.memory.facts[1].id)
  assert.equal(old.relations[0].id, child.memory.relations[0].id)
  assert.equal(old.facts[1].content, forgotten.content)
  assert.notEqual(old.facts[1].id, forgotten.id)
  assert.match(old.facts[1].id, uuid)
  assert.equal(old.relations[0].label, '청취자')
  assert.equal(child.memory.relations[0].label, '친구')
  assert.equal(
    new Set([...memoryIds(earlier), ...memoryIds(latest), ...memoryIds(old), ...memoryIds(child.memory)])
      .size,
    8,
  )
  checkKeys(db)
  assert.throws(() => db.prepare("UPDATE turns SET id='not-a-uuid' WHERE room_id=?").run(room.id), /CHECK/)
  assert.throws(
    () => store.transaction(() => store.saveMemory(child, { processed: 3, memory: latest }, '다른 방의 ID')),
    /UNIQUE/,
  )
  assert.deepEqual(store.room(child.id), child)

  const ids = turnIds(db, room.id)
  assert.equal(ids.length, 3)
  const edited = { ...messages[1], content: '다른 곡으로 할게요.' }
  store.replaceAfter(room.id, 1, [edited, messages[2]])
  assert.deepEqual(turnIds(db, room.id), ids)
  assert.equal(store.room(room.id).messages[1].content, edited.content)
  assert.deepEqual(store.room(room.id).memory, earlier)
  assert.deepEqual(store.room(child.id), child)
  assert.throws(
    () => db.prepare('UPDATE rooms SET parent_id=? WHERE id=?').run(randomUUID(), room.id),
    /FOREIGN KEY/,
  )
  store.deleteRoom(room.id)
  assert.deepEqual(store.room(child.id), { ...child, parentId: null, parentPosition: null })
  assert.deepEqual(store.history('room:' + child.id), revisions)
  for (const table of ['turns', 'memories', 'relationships', 'versions']) {
    assert.equal(db.prepare('SELECT 1 FROM ' + table + ' WHERE room_id=?').get(room.id), undefined)
  }
  checkKeys(db)
})

function legacyDatabase(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE config(id INTEGER PRIMARY KEY, body TEXT NOT NULL);
    CREATE TABLE bots(id TEXT PRIMARY KEY, body TEXT NOT NULL, updated INTEGER, favorite INTEGER DEFAULT 0);
    CREATE TABLE rooms(id TEXT PRIMARY KEY, botId TEXT REFERENCES bots(id) ON DELETE CASCADE,
      title TEXT, updated INTEGER, last TEXT, count INTEGER, prefs TEXT, snapshot TEXT);
    CREATE TABLE turns(room TEXT REFERENCES rooms(id) ON DELETE CASCADE, pos INTEGER, role TEXT, content TEXT,
      PRIMARY KEY(room,pos));
    CREATE TABLE versions(id INTEGER PRIMARY KEY, owner TEXT, date INTEGER, note TEXT, value TEXT, pos INTEGER);
    CREATE INDEX by_owner ON versions(owner,id);
  `)
  const { sourceId, ...body } = story
  const legacy = { ...body, id: 'radio-legacy' }
  const stableRoom = randomUUID()
  const config = JSON.stringify({ userName: '은하', platformPrompt: '내 지침' })
  db.prepare('INSERT INTO config VALUES(1,?)').run(config)
  const version = db.prepare('INSERT INTO versions(owner,date,note,value,pos) VALUES(?,1234,?,?,?)')
  const insert = db.prepare('INSERT INTO bots VALUES(?,?,1234,1)')
  for (const bot of [legacy, { ...body, id: randomUUID(), title: '다른 작품' }]) {
    insert.run(bot.id, JSON.stringify(bot))
    version.run('bot:' + bot.id, '옛 버전', JSON.stringify({ ...bot, title: '원제' }), 0)
  }
  // Legacy branches copied the same identifiers, even UUIDs, into multiple rooms.
  const first = { id: 'old-fact', content: '신청곡', keywords: ['노래'], pinned: true }
  const second = { ...first, id: randomUUID(), content: '방송' }
  // The old JSON format also allowed a fact and a relationship to share a key.
  const edge = { id: first.id, from: '이루나', to: '은하', label: '청취자', detail: '방송을 들었다.' }
  const earlier: Memory = { summary: '방송 중', facts: [first, second], relations: [edge] }
  const invalid = { ...earlier, facts: [{ ...first, id: 'history-only' }] }
  for (const [id, title] of [
    ['old-room', '원본'],
    [stableRoom, '원본 (분기)'],
  ]) {
    const memory = { ...earlier, summary: title, relations: [{ ...edge, label: '단골' }] }
    const current = { processed: 3, memory }
    db.prepare('INSERT INTO rooms VALUES(?,?,?,?,?,?,?,?)').run(
      id,
      legacy.id,
      title,
      5678,
      messages[2].content,
      3,
      JSON.stringify({ userName: '은하', note: '유지' }),
      JSON.stringify(current),
    )
    messages.forEach((m, i) => db.prepare('INSERT INTO turns VALUES(?,?,?,?)').run(id, i, m.role, m.content))
    const owner = 'room:' + id
    version.run(owner, '첫 기록', JSON.stringify({ processed: 1, memory: earlier }), 1)
    version.run(owner, '변경 전', JSON.stringify({ processed: 1, memory: invalid }), -1)
    version.run(owner, '최근', JSON.stringify(current), 3)
  }
  return { legacy, stableRoom, stableFact: second.id }
}

test('legacy database migration rewrites owners and snapshots per room and survives a full restart', async (t) => {
  const parent = resolve(tmpdir())
  const dir = mkdtempSync(join(parent, 'echo-uuid-'))
  const path = join(dir, 'legacy.sqlite')
  let db = new DatabaseSync(path)
  t.after(() => {
    if (db.isOpen) db.close()
    assert.equal(dirname(dir), parent)
    rmSync(dir, { recursive: true, maxRetries: 3 })
  })
  const { legacy, stableRoom, stableFact } = legacyDatabase(db)
  const original = db.prepare('SELECT id FROM bots WHERE id != ?').get(legacy.id)?.id
  const component = legacy.components[0]
  const bundle = async (id: string, code = component.code) =>
    join(dir, 'widgets', (await widgetKey(id, { ...component, code })) + '.js')
  mkdirSync(join(dir, 'widgets'))
  writeFileSync(await bundle(legacy.id), 'reviewed')
  writeFileSync(await bundle(legacy.id, 'other code'), 'unrelated')
  const metadata = () => db.prepare('SELECT id,date,pos,note FROM versions ORDER BY id').all()
  const originalVersions = metadata()
  const store = new Store(db)
  assert.deepEqual(metadata(), originalVersions)
  const backups = () => readdirSync(dir).filter((file) => /^before-uuid-.*\.sqlite$/.test(file))
  assert.equal(backups().length, 1)
  const backup = new DatabaseSync(join(dir, backups()[0]), { readOnly: true })
  try {
    assert.equal(backup.prepare('PRAGMA user_version').get()?.user_version, 0)
    assert.equal(backup.prepare("SELECT botId FROM rooms WHERE id='old-room'").get()?.botId, legacy.id)
  } finally {
    backup.close()
  }
  const library = store.library()
  assert.equal(library.settings.platformPrompt, '내 지침')
  const vault = store.vault()
  assert.equal(vault.items.length, 1)
  assert.equal(vault.primaryId, vault.items[0].id)
  assert.equal(vault.items[0].userName, '은하')
  assert.equal(vault.items[0].content, '')
  assert.equal(library.bots.length, 2)
  assert.ok(library.bots.some((bot) => bot.id === original))
  const bot = library.bots.find((b) => b.sourceId === legacy.id)
  assert.ok(bot)
  assert.equal(readFileSync(await bundle(bot.id), 'utf8'), 'reviewed')
  assert.equal(readFileSync(await bundle(legacy.id), 'utf8'), 'reviewed')
  assert.equal(existsSync(await bundle(bot.id, 'other code')), false)
  assert.equal(existsSync(await bundle(String(original))), false)
  assert.equal(bot.favorite, true)
  assert.equal(bot.updated, 1234)
  assert.deepEqual(store.bot(bot.id), { ...legacy, id: bot.id, sourceId: legacy.id })
  const priorBot = store.history<Bot>('bot:' + bot.id)[0]
  assert.equal(priorBot.value.title, '원제')
  assert.equal(priorBot.value.id, bot.id)
  assert.equal(priorBot.value.sourceId, legacy.id)
  assert.deepEqual(store.history('bot:' + legacy.id), [])
  assert.deepEqual(store.history('room:old-room'), [])
  assert.equal(library.rooms.length, 2)
  assert.ok(library.rooms.some((r) => r.id === stableRoom))
  const state = (s: Store) =>
    library.rooms.map(({ id }) => ({
      room: s.room(id),
      turns: turnIds(s.db, id),
      versions: s.history<MemorySnapshot>('room:' + id),
    }))
  const migrated = state(store)
  const allIds = new Set<string>()
  for (const { room, turns, versions } of migrated) {
    assert.deepEqual([room.botId, room.parentId, room.parentPosition], [bot.id, null, null])
    assert.deepEqual([room.count, room.processed, room.updated, room.prefs.note], [3, 3, 5678, '유지'])
    assert.deepEqual(
      room.messages.map((m) => ({ ...m })),
      messages,
    )
    assert.equal(turns.length, 3)
    assert.equal(room.memory.summary, room.title)
    assert.equal(room.memory.relations[0].fromId, 'lead')
    assert.equal(room.memory.relations[0].toId, undefined)
    assert.deepEqual(
      versions.map((v) => v.note),
      ['최근', '변경 전', '첫 기록'],
    )
    assert.deepEqual(versions[0].value, { memory: room.memory, processed: 3 })
    const initial = versions[2].value.memory
    assert.deepEqual(memoryIds(initial), memoryIds(room.memory))
    assert.deepEqual(
      room.memory.facts.map((f) => f.content),
      ['신청곡', '방송'],
    )
    assert.deepEqual(room.memory.facts[0].keywords, ['노래'])
    assert.equal(room.memory.facts[0].pinned, true)
    const changes = relationTimeline(db, room.id)
    assert.equal(changes.length, 2)
    assert.deepEqual(changes[0].previous, initial.relations[0])
    assert.deepEqual(changes[0].current, room.memory.relations[0])
    assert.equal(versions[1].value.memory.relations[0].id, initial.relations[0].id)
    for (const key of [...memoryIds(room.memory), versions[1].value.memory.facts[0].id]) {
      assert.match(key, uuid)
      allIds.add(key)
    }
  }
  assert.equal(allIds.size, 8)
  assert.ok(allIds.has(stableFact))
  checkKeys(db)
  db.close()
  db = new DatabaseSync(path)
  const restarted = new Store(db)
  assert.equal(backups().length, 1)
  assert.deepEqual(restarted.library(), library)
  assert.deepEqual(restarted.vault(), vault)
  assert.deepEqual(state(restarted), migrated)
  checkKeys(db)
})

test('failure partway through migration rolls back the schema and preserves the old data for a retry', (t) => {
  const db = new DatabaseSync(':memory:')
  t.after(() => db.close())
  const { stableRoom } = legacyDatabase(db)
  const snapshot = db.prepare('SELECT snapshot FROM rooms WHERE id=?').get(stableRoom)!.snapshot
  const replace = db.prepare('UPDATE rooms SET snapshot=? WHERE id=?')
  replace.run('{', stableRoom)
  const original = db.prepare('SELECT * FROM versions ORDER BY id').all()
  assert.throws(() => new Store(db))
  assert.equal(db.prepare('PRAGMA user_version').get()?.user_version, 0)
  assert.deepEqual(db.prepare('SELECT * FROM versions ORDER BY id').all(), original)
  assert.equal(db.prepare('SELECT count(*) AS n FROM turns WHERE room=?').get(stableRoom)?.n, 3)
  replace.run(snapshot, stableRoom)
  assert.equal(new Store(db).room(stableRoom).memory.facts.length, 2)
  checkKeys(db)
})
