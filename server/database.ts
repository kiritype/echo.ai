import { createHash, randomUUID } from 'node:crypto'
import { constants, copyFileSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import type { DatabaseSync } from 'node:sqlite'
import type { Bot, MemorySnapshot } from '../shared.ts'
import { widgetIdentity } from '../widgetKey.ts'
import { importedBot, snapshotMapper, writeMemory } from './records.ts'
import { uuidSchema } from './schema.ts'

const version = 2
const hex = '[0-9a-f]'
const uuid = [
  hex.repeat(8),
  hex.repeat(4),
  '[1-8]' + hex.repeat(3),
  '[89ab]' + hex.repeat(3),
  hex.repeat(12),
].join('-')
const pk = `TEXT PRIMARY KEY NOT NULL CHECK(length(id)=36 AND id GLOB '${uuid}')`

const schema = `
  CREATE TABLE IF NOT EXISTS config (id INTEGER PRIMARY KEY, body TEXT NOT NULL);
  CREATE TABLE bots (
    id ${pk}, source_id TEXT, body TEXT NOT NULL, updated INTEGER NOT NULL,
    favorite INTEGER NOT NULL DEFAULT 0 CHECK(favorite IN (0,1)),
    CHECK(json_extract(body,'$.id') IS id),
    CHECK(json_extract(body,'$.sourceId') IS source_id)
  );
  CREATE INDEX by_source ON bots(source_id);
  CREATE TABLE rooms (
    id ${pk}, bot_id TEXT NOT NULL REFERENCES bots(id) ON DELETE CASCADE,
    parent_id TEXT REFERENCES rooms(id) ON DELETE SET NULL CHECK(parent_id <> id),
    parent_position INTEGER CHECK(parent_position >= 0),
    title TEXT NOT NULL, updated INTEGER NOT NULL, last TEXT NOT NULL DEFAULT '',
    count INTEGER NOT NULL DEFAULT 0, prefs TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '', processed INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX by_bot ON rooms(bot_id);
  CREATE INDEX by_parent ON rooms(parent_id);
  CREATE TABLE turns (
    id ${pk}, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK(position>=0), role TEXT NOT NULL CHECK(role IN ('assistant','user')),
    content TEXT NOT NULL, UNIQUE(room_id,position)
  );
  CREATE TABLE memories (
    id ${pk}, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK(position>=0), content TEXT NOT NULL, keywords TEXT NOT NULL,
    pinned INTEGER NOT NULL CHECK(pinned IN (0,1)), UNIQUE(room_id,position)
  );
  CREATE TABLE relationships (
    id ${pk}, room_id TEXT NOT NULL REFERENCES rooms(id) ON DELETE CASCADE,
    position INTEGER NOT NULL CHECK(position>=0), from_name TEXT NOT NULL, to_name TEXT NOT NULL,
    label TEXT NOT NULL, detail TEXT NOT NULL, UNIQUE(room_id,position)
  );
  CREATE TABLE versions (
    id INTEGER PRIMARY KEY, owner TEXT NOT NULL, date INTEGER NOT NULL, note TEXT NOT NULL,
    value TEXT NOT NULL, pos INTEGER NOT NULL,
    bot_id TEXT GENERATED ALWAYS AS (CASE WHEN substr(owner,1,4)='bot:' THEN substr(owner,5) END)
      REFERENCES bots(id) ON DELETE CASCADE,
    room_id TEXT GENERATED ALWAYS AS (CASE WHEN substr(owner,1,5)='room:' THEN substr(owner,6) END)
      REFERENCES rooms(id) ON DELETE CASCADE,
    CHECK(bot_id IS NOT NULL OR room_id IS NOT NULL)
  );
  CREATE INDEX by_owner ON versions(owner,id);
  CREATE INDEX by_version_bot ON versions(bot_id);
  CREATE INDEX by_version_room ON versions(room_id);
`

const vaultSchema = `
  CREATE TABLE vault_folders (
    id ${pk}, kind TEXT NOT NULL CHECK(kind IN ('persona','note')),
    name TEXT NOT NULL, name_key TEXT NOT NULL, UNIQUE(kind,name_key)
  );
  CREATE TABLE vault_items (
    id ${pk}, kind TEXT NOT NULL CHECK(kind IN ('persona','note')),
    folder_id TEXT REFERENCES vault_folders(id) ON DELETE SET NULL,
    title TEXT NOT NULL, content TEXT NOT NULL,
    user_name TEXT NOT NULL DEFAULT '', avatar TEXT NOT NULL DEFAULT '',
    version INTEGER NOT NULL DEFAULT 1 CHECK(version>0)
  );
  CREATE TABLE vault_state (
    id INTEGER PRIMARY KEY CHECK(id=1), primary_id TEXT NOT NULL REFERENCES vault_items(id),
    revision INTEGER NOT NULL DEFAULT 1 CHECK(revision>0)
  );
`

function currentVersion(db: DatabaseSync) {
  return Number(db.prepare('PRAGMA user_version').get()!.user_version)
}

function legacy(db: DatabaseSync) {
  return db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='bots'").get()
}

// SQLite includes committed WAL pages in this consistent, standalone backup.
export function backupBeforeUpgrade(db: DatabaseSync) {
  const path = db.location()
  const existing = currentVersion(db)
  if (!path || (existing !== 0 && existing !== 1) || !legacy(db)) return
  const prefix = existing === 0 ? 'before-uuid-' : 'before-vault-'
  const backup = join(dirname(path), prefix + Date.now() + '-' + randomUUID() + '.sqlite')
  db.prepare('VACUUM INTO ?').run(backup)
}

// Only transfer an already approved bundle from the exact previous work and
// source. Never grant trust based on an import's user-supplied sourceId.
function preserveBundles(db: DatabaseSync, oldId: string, bot: Bot) {
  const path = db.location()
  if (!path || oldId === bot.id) return
  const folder = join(dirname(path), 'widgets')
  for (const component of bot.components ?? []) {
    const file = (id: string) =>
      join(folder, createHash('sha256').update(widgetIdentity(id, component)).digest('hex') + '.js')
    const src = file(oldId)
    const dest = file(bot.id)
    if (existsSync(src) && !existsSync(dest)) copyFileSync(src, dest, constants.COPYFILE_EXCL)
  }
}

function migrate(db: DatabaseSync) {
  db.exec(`
    ALTER TABLE turns RENAME TO legacy_turns;
    ALTER TABLE rooms RENAME TO legacy_rooms;
    ALTER TABLE bots RENAME TO legacy_bots;
    ALTER TABLE versions RENAME TO legacy_versions;
    DROP INDEX IF EXISTS by_owner;
    CREATE INDEX legacy_by_owner ON legacy_versions(owner,id);
  `)
  db.exec(schema)
  const revisions = db.prepare('SELECT id,date,note,value,pos FROM legacy_versions WHERE owner=? ORDER BY id')
  const revision = db.prepare('INSERT INTO versions(id,owner,date,note,value,pos) VALUES(?,?,?,?,?,?)')
  const botIds = new Map<string, string>()
  const insertBot = db.prepare('INSERT INTO bots(id,source_id,body,updated,favorite) VALUES(?,?,?,?,?)')
  for (const row of db.prepare('SELECT * FROM legacy_bots').iterate()) {
    const old = String(row.id)
    const bot = importedBot({ ...JSON.parse(String(row.body)), id: old })
    botIds.set(old, bot.id)
    insertBot.run(bot.id, bot.sourceId ?? null, JSON.stringify(bot), row.updated, row.favorite ?? 0)
    preserveBundles(db, old, bot)
    for (const r of revisions.iterate('bot:' + old)) {
      const value = { ...JSON.parse(String(r.value)), id: bot.id, sourceId: bot.sourceId }
      preserveBundles(db, old, value)
      revision.run(r.id, 'bot:' + bot.id, r.date, r.note, JSON.stringify(value), r.pos)
    }
  }

  const used = new Set<string>()
  const room = db.prepare('INSERT INTO rooms(id,bot_id,title,updated,last,count,prefs) VALUES(?,?,?,?,?,?,?)')
  const turns = db.prepare('SELECT pos,role,content FROM legacy_turns WHERE room=? ORDER BY pos')
  const turn = db.prepare('INSERT INTO turns(id,room_id,position,role,content) VALUES(?,?,?,?,?)')
  for (const row of db.prepare('SELECT * FROM legacy_rooms ORDER BY rowid').iterate()) {
    const old = String(row.id)
    const id = uuidSchema.safeParse(old).success ? old : randomUUID()
    const botId = botIds.get(String(row.botId))
    if (!botId) throw new Error('작품이 없는 채팅방을 발견했습니다.')
    room.run(id, botId, row.title, row.updated, row.last, row.count, row.prefs)
    for (const t of turns.iterate(old)) turn.run(randomUUID(), id, t.pos, t.role, t.content)
    const remap = snapshotMapper(used)
    const snapshot = (raw: unknown) => remap(JSON.parse(String(raw)) as MemorySnapshot)
    writeMemory(db, id, snapshot(row.snapshot))
    for (const r of revisions.iterate('room:' + old)) {
      revision.run(r.id, 'room:' + id, r.date, r.note, JSON.stringify(snapshot(r.value)), r.pos)
    }
  }
  for (const name of ['bots', 'rooms', 'turns', 'versions']) {
    if (
      !db.prepare(`SELECT 1 WHERE (SELECT count(*) FROM ${name})=(SELECT count(*) FROM legacy_${name})`).get()
    )
      throw new Error('이전 데이터의 수가 일치하지 않습니다. 이관을 중단했습니다.')
  }
  db.exec(
    'DROP TABLE legacy_turns; DROP TABLE legacy_rooms; DROP TABLE legacy_bots; DROP TABLE legacy_versions;',
  )
}

// Called within the same BEGIN IMMEDIATE as first-run initialization.
export function initializeDatabase(db: DatabaseSync) {
  const existing = currentVersion(db)
  // An additive, isolated library. Existing work and room records need no rewriting.
  if (existing !== version) {
    if (existing !== 0 && existing !== 1) throw new Error('더 새로운 Echo에서 만든 데이터베이스입니다.')
    if (existing === 0) {
      if (legacy(db)) migrate(db)
      else db.exec(schema)
    }
    db.exec(vaultSchema)
    db.exec('PRAGMA user_version=' + version)
  }
  db.exec('CREATE TABLE IF NOT EXISTS actor_library (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)')
  db.exec('CREATE TABLE IF NOT EXISTS image_gallery (id INTEGER PRIMARY KEY CHECK(id=1), body TEXT NOT NULL)')
  db.exec(`CREATE TABLE IF NOT EXISTS turn_assets (
    turn_id TEXT PRIMARY KEY NOT NULL REFERENCES turns(id) ON DELETE CASCADE,
    body TEXT NOT NULL
  )`)
  if (existing !== version && db.prepare('PRAGMA foreign_key_check').get())
    throw new Error('데이터 연결을 확인하세요. 이관을 중단했습니다.')
}
