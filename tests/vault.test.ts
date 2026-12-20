import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempDisposableSync, readdirSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { buffer } from 'node:stream/consumers'
import test from 'node:test'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { createApp } from '../server/app.ts'
import { Store } from '../server/storage/store.ts'
import { vaultCommandSchema, uuidSchema } from '../server/storage/schema.ts'
import { seeds } from '../server/storage/seeds.ts'
import { connectedSettings } from '../shared/models/modelRoutes.ts'
import type { Room, Vault } from '../shared/types.ts'

const story = {
  ...seeds[0],
  id: randomUUID(),
  cover: '',
  images: [],
  characters: seeds[0].characters.map((c) => ({ ...c, avatar: '' })),
  greeting: '{{user}} 님',
  openings: [{ id: 'second', title: '둘', content: '둘째 날 {{USER}}' }],
}
const profile = {
  op: 'save',
  kind: 'persona',
  title: '보관용-라디오',
  userName: '하늘',
  content: '심야 방송 작가',
  folderId: null,
}
const note = { op: 'save', kind: 'note', title: '기록 지침', content: '단서를 찾아라', folderId: null }

test('v1 migration backs up the previous database once and preserves existing room and branch snapshots', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-v1-'))
  const path = join(temp.path, 'legacy.sqlite')
  let store = new Store(path)
  t.after(() => {
    if (store.db.isOpen) store.db.close()
    temp.remove()
  })
  store.saveSettings({ ...store.settings, userName: '기존 역할', persona: '기존 프로필' })
  store.saveBot(story)
  const room = store.start(story)
  const { personaSource, ...legacy } = room.prefs
  store.savePrefs(room, room.title, {
    ...legacy,
    userName: '이전 방',
    note: '기존 방의 노트',
    avatar: '/uploads/old.webp',
  })
  const child = store.create(story, store.room(room.id), 1)
  const before = [store.room(room.id), child]
  store.db.exec(
    'DROP TABLE vault_state;DROP TABLE vault_items;DROP TABLE vault_folders;PRAGMA user_version=1',
  )
  store.db.close()
  store = new Store(path)
  const backups = () => readdirSync(temp.path).filter((file) => file.startsWith('before-vault-'))
  assert.equal(backups().length, 1)
  const backup = new DatabaseSync(join(temp.path, backups()[0]), { readOnly: true })
  try {
    assert.equal(backup.prepare('PRAGMA user_version').get()?.user_version, 1)
    assert.equal(backup.prepare('SELECT count(*) AS n FROM rooms').get()?.n, 2)
  } finally {
    backup.close()
  }
  const vault = store.vault()
  assert.equal(vault.items.length, 1)
  assert.equal(vault.primaryId, vault.items[0].id)
  assert.equal(vault.items[0].userName, '기존 역할')
  assert.equal(vault.items[0].content, '기존 프로필')
  assert.equal(store.db.prepare('PRAGMA user_version').get()?.user_version, 3)
  assert.equal(store.start(story).prefs.personaSource?.id, vault.primaryId)
  store.db.close()
  store = new Store(path)
  assert.deepEqual(store.vault(), vault)
  assert.deepEqual(
    before.map((r) => store.room(r.id)),
    before,
  )
  assert.equal(backups().length, 1)
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('vault mutations validate folder ownership, protect the only persona and change the primary atomically', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const save = (data: object) =>
    db.saveVault(vaultCommandSchema.parse({ revision: db.vault().revision, ...data })).id
  const primary = db.vault().primaryId
  assert.throws(() => save({ op: 'remove', id: primary }))
  const folder = save({ op: 'folder', kind: 'persona', name: 'Novel' })
  assert.throws(() => save({ op: 'folder', kind: 'persona', name: ' novel ' }))
  assert.throws(() => save({ op: 'folder', kind: 'note', name: '미분류' }))
  const notes = save({ op: 'folder', kind: 'note', name: 'Novel' })
  assert.throws(() => save({ ...profile, folderId: notes }))
  assert.throws(() => save({ ...note, folderId: folder }))
  const other = save({ ...profile, folderId: folder })
  const entry = save({ ...note, folderId: notes })
  assert.ok([folder, notes, other, entry].every((id) => uuidSchema.safeParse(id).success))
  save({ op: 'folder', id: folder, kind: 'persona', name: '역할' })
  assert.equal(db.vault().folders.find((f) => f.id === folder)?.name, '역할')
  save({ op: 'dropFolder', id: folder })
  assert.equal(db.vault().items.find((item) => item.id === other)?.folderId, null)
  assert.equal(db.vault().items.find((item) => item.id === entry)?.folderId, notes)
  assert.throws(() => save({ op: 'primary', id: entry }))
  assert.throws(() => save({ op: 'remove', id: primary, replacement: entry }))
  assert.throws(() => save({ op: 'remove', id: primary, replacement: primary }))
  assert.throws(() => save({ op: 'primary', id: other, revision: 1 }))
  const before = db.vault()
  const oldEditor = connectedSettings(db.settings)
  assert.throws(
    () =>
      db.transaction(() => {
        save({ op: 'remove', id: primary, replacement: other })
        throw new Error('rollback')
      }),
    /rollback/,
  )
  assert.deepEqual(db.vault(), before)
  assert.equal(db.settings.userName, '여행자')
  save({ op: 'remove', id: primary, replacement: other })
  assert.equal(db.settings.userName, profile.userName)
  assert.equal(db.vault().primaryId, other)
  assert.throws(() => save({ op: 'remove', id: other }))
  save({ ...profile, id: other, userName: '새 이름' })
  const current = db.vault()
  db.saveSettings({ ...oldEditor, interval: 3 })
  assert.deepEqual(db.vault(), current)
  assert.equal(db.settings.interval, 3)
  assert.equal(db.settings.userName, '새 이름')
  assert.equal(db.vault().items.find((i) => i.id === other)?.version, 2)
  assert.deepEqual(new Store(db.db).vault(), db.vault())
})

test('vault API copies the chosen identity and ordered notes, preserves room changes and excludes personal data from work exports', async (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-vault-'))
  const { app, db } = createApp(temp.path)
  const server = createServer(app)
  t.after(async () => {
    await server[Symbol.asyncDispose]()
    db.db.close()
    temp.remove()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const addr = server.address()
  assert.ok(addr && typeof addr !== 'string')
  const base = 'http://127.0.0.1:' + addr.port + '/api/'
  async function request(path: string, data?: unknown, status = 200) {
    const response = await fetch(
      base + path,
      data === undefined
        ? {}
        : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(data) },
    )
    const result = await response.json()
    assert.equal(response.status, status, JSON.stringify(result).slice(0, 160))
    return result
  }
  const image = await sharp({ create: { width: 10, height: 10, channels: 3, background: 'blue' } })
    .png()
    .toBuffer()
  const upload = await fetch(base + 'upload', {
    method: 'POST',
    headers: { 'content-type': 'image/png' },
    body: new Uint8Array(image),
  })
  const avatar = (await upload.json()).url
  assert.match(avatar, /^\/uploads\/.+\.webp$/)
  let vault: Vault = await request('vault')
  async function save(input: object): Promise<string> {
    const result = await request('vault', { revision: vault.revision, ...input })
    vault = result.vault
    return result.id
  }
  db.saveBot(story)
  const start = 'bots/' + story.id + '/rooms'
  const before = await request(start, {})
  const personaId = await save({ ...profile, avatar })
  const a = await save(note)
  const b = await save({ ...note, title: '중요한 순서', content: '천천히 걷는다' })
  await save({ ...note, title: '미선택', content: '보내지 않는 노트' })
  await request('vault', { ...profile, avatar: 'https://example.org/avatar', revision: vault.revision }, 400)
  await request('vault', { ...profile, userName: '  ', revision: vault.revision }, 400)
  await request('vault', { ...note, content: '가'.repeat(10001), revision: vault.revision }, 400)
  for (const bad of [
    { personaId: a },
    { personaId: randomUUID() },
    { noteIds: [personaId] },
    { noteIds: [a, a] },
    { noteIds: [randomUUID()] },
    { vaultRevision: 1 },
  ])
    await request(start, bad, 400)
  assert.equal(db.library().rooms.length, 1)
  const selected: Room = await request(start, {
    personaId,
    noteIds: [b, a],
    openingId: 'second',
    vaultRevision: vault.revision,
  })
  const path = 'rooms/' + selected.id
  assert.equal(selected.messages[0].content, '둘째 날 하늘')
  assert.equal(selected.prefs.avatar, avatar)
  assert.deepEqual(selected.prefs.personaSource, { id: personaId, version: 1 })
  assert.deepEqual(
    selected.prefs.notes.map((n) => n.source?.id),
    [b, a],
  )
  for (const n of selected.prefs.notes) {
    assert.ok(n.enabled)
    assert.notEqual(n.id, n.source?.id)
  }
  const { system } = await request(path + '/context', { content: '진행' })
  assert.ok(system.includes(profile.content))
  assert.ok(system.includes(note.content) && system.indexOf('천천히 걷는다') < system.indexOf(note.content))
  assert.doesNotMatch(system, /보관용-라디오|보내지 않는 노트|\/uploads\//)
  const recording = JSON.stringify(await request(path + '/memory-context'))
  assert.doesNotMatch(recording, /심야 방송 작가|단서를 찾아라|천천히 걷는다|보관용-라디오|보내지 않는 노트/)
  await save({ op: 'primary', id: personaId })
  const primary = await request(start, {})
  assert.equal(primary.prefs.avatar, avatar)
  assert.equal(primary.messages[0].content, '하늘 님')
  assert.deepEqual(primary.prefs.notes, [])
  assert.deepEqual(await request('rooms/' + before.id), before)
  await save({ ...note, id: a, content: '바뀐 노트' })
  await save({ ...profile, id: personaId, userName: '바뀐 이름' })
  await save({ op: 'remove', id: b })
  await save({ op: 'remove', id: personaId, replacement: before.prefs.personaSource.id })
  assert.deepEqual(await request(path), selected)
  const prefs = {
    ...selected.prefs,
    note: '이 방 전용',
    notes: selected.prefs.notes.map((n) => ({ ...n, enabled: n.source?.id !== b })),
  }
  const room = await request(path + '/prefs', { prefs, title: selected.title })
  assert.deepEqual(room.prefs, prefs)
  const duplicate = { ...prefs.notes[0], id: randomUUID() }
  await request(
    path + '/prefs',
    { prefs: { ...prefs, notes: [...prefs.notes, duplicate] }, title: selected.title },
    400,
  )
  assert.deepEqual(await request(path), room)
  const context = (await request(path + '/context', { content: '진행' })).system
  assert.match(context, /이 방 전용/)
  assert.match(context, /단서를 찾아라/)
  assert.doesNotMatch(context, /천천히 걷는다|바뀐 노트/)
  const branch = await request(path + '/branch', { count: 1 })
  assert.deepEqual(branch.prefs, prefs)
  assert.equal((await fetch(base.slice(0, -5) + avatar)).status, 200)
  for (const format of ['echo', 'atelier']) {
    const response = await fetch(base + 'bots/' + story.id + '/export?format=' + format)
    assert.equal(response.status, 200)
    const zip = await yauzl.fromBufferPromise(Buffer.from(await response.arrayBuffer()))
    try {
      for await (const entry of zip.eachEntry()) {
        assert.doesNotMatch(entry.fileName, /\.webp$/)
        const text = (await buffer(await zip.openReadStreamPromise(entry))).toString()
        assert.doesNotMatch(
          text,
          /보관용-라디오|보내지 않는 노트|단서를 찾아라|이 방 전용|바뀐 노트|바뀐 이름/,
        )
      }
    } finally {
      zip.close()
    }
  }
})
