import assert from 'node:assert/strict'
import { randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { readGallery, saveGallery } from '../server/media/gallery.ts'
import { createSecureApp } from '../server/security/security.ts'
import { answerPreview } from '../server/storage/answerVersions.ts'
import { seeds } from '../server/storage/seeds.ts'
import { SaveConflict, Store } from '../server/storage/store.ts'
import type { TokenReceipt } from '../shared/chat/tokenReceipt.ts'
import type { AnswerPreview, Room } from '../shared/types.ts'
import { imageMarkdown } from '../shared/works/gallery.ts'

function makeVersions(store: Store) {
  const bot = { ...seeds[0], greeting: '', characters: [], initialRelations: [], lore: [], images: [] }
  store.saveBot(bot)
  const roomId = store.start(bot).id
  const read = () => store.room(roomId)
  const path = 'harbor.png'
  // A and B used the same Markdown path with different uploads. C had no binding.
  const versions = ['A', 'B', 'C', 'D'].map((name, index) => ({
    model: 'fixture-' + name,
    at: 1700000000000 + index,
    content: name + '-' + randomUUID() + ' ' + imageMarkdown(path),
    assets: name === 'C' ? [] : [{ path, url: '/uploads/' + randomUUID() + '.webp' }],
  }))
  const ids: string[] = []
  for (const [index, answer] of versions.entries()) {
    const room = read()
    const reply = { role: 'assistant' as const, content: answer.content }
    const scope = { available: answer.assets }
    store.transaction(() => {
      if (!index) store.replaceAfter(roomId, 0, [{ role: 'user', content: 'Open' }, reply], scope)
      else store.replaceAnswer(room, reply, scope)
      store.saveReceipt(roomId, {
        kind: index ? 'retry' : 'chat',
        position: 1,
        at: answer.at,
        provider: 'custom',
        model: answer.model,
        maxTokens: 512,
        estimatedInput: 10,
        usage: { input: 10, output: 50 + index, visible: 50 + index },
      })
    })
    const current = read()
    const answerId = current.messageIds![1]
    const { version } = answerPreview(store.db, roomId, answerId)
    ids.push(version.id)
    assert.equal(version.ordinal, index + 1)
    assert.equal(version.model, answer.model)
    assert.equal(store.receipts(roomId)[0].answerVersionId, version.id)
    if (index === 2) {
      const first = answerPreview(store.db, roomId, answerId, 1)
      store.replaceAnswer(
        current,
        { role: 'assistant', content: first.version.content },
        { copied: { 1: first.version.assets } },
        first.version.id,
      )
      assert.equal(read().lastAnswerTokens?.count, 50)
      assert.equal(store.receipts(roomId).length, 3)
    }
  }
  const [inputId, answerId] = read().messageIds!
  assert.equal(ids[0], answerId)
  assert.equal(new Set(ids).size, 4)
  return { roomId, inputId, answerId, versions, ids }
}

test('room receipts resolve the stored and confirmed answer by version ID without rewriting usage', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const { roomId, answerId } = makeVersions(store)
  const receiptVersions = () =>
    store.receipts(roomId, { includeVersions: true }).map((entry) => entry.replyVersion)
  const saved = [
    { ordinal: 4, total: 4, status: 'saved' },
    { ordinal: 3, total: 4 },
    { ordinal: 2, total: 4 },
    { ordinal: 1, total: 4 },
  ]
  assert.deepEqual(receiptVersions(), saved)
  const previous = store.receipts(roomId)
  const room = store.room(roomId)
  const { version } = answerPreview(store.db, roomId, answerId, 2)
  store.previewSelection(room, version)
  assert.deepEqual(receiptVersions(), saved)
  store.transaction(() => {
    store.selectAnswer(room, version)
    store.replaceAfter(roomId, room.count, [
      { role: 'user', content: 'Continue' },
      { role: 'assistant', content: 'Next' },
    ])
  })
  assert.deepEqual(receiptVersions(), [
    { ordinal: 4, total: 4 },
    { ordinal: 3, total: 4 },
    { ordinal: 2, total: 4, status: 'confirmed' },
    { ordinal: 1, total: 4 },
  ])
  assert.deepEqual(store.receipts(roomId), previous)
})

test('a failed receipt insert rolls back the replacement, selection and version list together', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const { roomId, answerId } = makeVersions(store)
  const room = store.room(roomId)
  const before = store.receipts(roomId)
  store.db.exec(`CREATE TEMP TRIGGER failed_receipt BEFORE INSERT ON token_receipts
    BEGIN SELECT RAISE(ABORT, 'fixture receipt failure'); END`)
  assert.throws(
    () =>
      store.transaction(() => {
        store.replaceAnswer(room, { role: 'assistant', content: 'Uncommitted reply' }, {})
        store.saveReceipt(roomId, {
          kind: 'retry',
          position: 1,
          at: 1700000000010,
          model: 'fixture-rollback',
          provider: 'custom',
          maxTokens: 512,
          estimatedInput: 10,
          usage: { input: 10, output: 50 },
        })
      }),
    /fixture receipt failure/,
  )
  assert.deepEqual(store.room(roomId), room)
  assert.deepEqual(store.receipts(roomId), before)
  assert.throws(() => answerPreview(store.db, roomId, answerId, 5))
})

test('previewing the next turn restores every binding and rejects a stale candidate at commit', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const { roomId, answerId, versions, ids } = makeVersions(store)
  const before = store.room(roomId)
  const { version } = answerPreview(store.db, roomId, answerId, 1)
  let commits = 0
  store.onCommit = () => commits++
  const projected = store.previewSelection(before, version)
  assert.equal(projected.messages[1].content, versions[0].content)
  assert.deepEqual(projected.turnAssets, { 1: versions[0].assets })
  assert.equal(projected.answerVersions![answerId].id, ids[0])
  assert.equal(commits, 0)
  assert.equal(store.db.isTransaction, false)
  assert.deepEqual(store.room(roomId), before)
  assert.throws(
    () =>
      store.transaction(() => {
        store.selectAnswer(before, version)
        store.replaceAfter(roomId, before.count, [
          { role: 'user', content: 'Continue' },
          { role: 'assistant', content: 'Next' },
        ])
        throw new Error('abort before saving the next receipt')
      }),
    /abort before saving the next receipt/,
  )
  assert.equal(commits, 0)
  assert.deepEqual(store.room(roomId), before)

  store.replaceAnswer(before, { role: 'assistant', content: 'Another version' }, {})
  const changed = store.room(roomId)
  assert.throws(() => store.previewSelection(before, version), SaveConflict)
  assert.equal(store.db.isTransaction, false)
  assert.throws(() => store.transaction(() => store.selectAnswer(before, version)), SaveConflict)
  assert.deepEqual(store.room(roomId), changed)
})

test('all version assets retain gallery references across restart until pair deletion detaches receipts', (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-answer-gallery-'))
  const filename = join(temp.path, 'echo.sqlite')
  let store = new Store(filename)
  t.after(() => {
    if (store.db.isOpen) store.db.close()
    temp.remove()
  })
  const { roomId, inputId, answerId, versions, ids } = makeVersions(store)
  const items = versions.flatMap((v) =>
    v.assets.map(({ url }) => ({ id: randomUUID(), url, path: v.model + '.png' })),
  )
  mkdirSync(join(temp.path, 'uploads'), { recursive: true })
  for (const item of items) writeFileSync(join(temp.path, item.url.slice(1)), 'test image')
  store.transaction(() => saveGallery(store.db, temp.path, { revision: 1, items, folders: [] }))
  store.db.close()
  store = new Store(filename)
  const room = store.room(roomId)
  assert.deepEqual(room.messageIds, [inputId, answerId])
  assert.deepEqual(room.turnAssets, { 1: versions[3].assets })
  assert.equal(room.lastAnswerTokens?.count, 53)
  for (const [index, saved] of versions.entries()) {
    const preview = answerPreview(store.db, roomId, answerId, index + 1)
    assert.deepEqual(preview.current, { id: ids[3], ordinal: 4, total: 4 })
    assert.deepEqual(preview.version, { ...saved, id: ids[index], ordinal: index + 1, total: 4 })
  }
  const gallery = readGallery(store.db)
  for (const item of items) assert.deepEqual(gallery.usage[item.id], ['대화 기록 · ' + room.title])
  const empty = store.deletePair(room, inputId, answerId)
  assert.equal(empty.answerVersions, undefined)
  assert.equal(empty.turnAssets, undefined)
  assert.equal(store.db.prepare('SELECT count(*) AS n FROM answer_versions').get()?.n, 0)
  for (const usage of Object.values(readGallery(store.db).usage)) assert.deepEqual(usage, [])
  const receipts = store.receipts(roomId).reverse()
  assert.deepEqual(
    receipts.map((receipt) => receipt.answerVersionId),
    ids,
  )
  assert.ok(receipts.every((receipt) => receipt.detached && receipt.messageId === answerId))
  assert.deepEqual(store.receipts(roomId, { includeVersions: true }).reverse(), receipts)
  assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), [])
})

test('encrypted lock and reopen retain versions, their own images and original receipt identities', async (t) => {
  const temp = mkdtempDisposableSync(join(tmpdir(), 'echo-answer-lock-'))
  const store = new Store(join(temp.path, 'echo.sqlite'))
  t.after(() => {
    if (store.db.isOpen) store.db.close()
    temp.remove()
  })
  const { roomId, answerId, versions, ids } = makeVersions(store)
  store.db.close()
  const runtime = createSecureApp(temp.path)
  const server = createServer(runtime.app).listen(0, '127.0.0.1')
  try {
    await once(server, 'listening')
    const address = server.address()
    assert.ok(address && typeof address !== 'string')
    const origin = 'http://127.0.0.1:' + address.port
    let cookie = ''
    async function api<T>(path: string, data?: unknown, expected = 200): Promise<T> {
      const response = await fetch(origin + '/api/' + path, {
        method: data === undefined ? 'GET' : 'POST',
        headers: { origin, cookie, 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      })
      assert.equal(response.status, expected, path)
      cookie = response.headers.get('set-cookie')?.split(';')[0] ?? cookie
      return response.json()
    }
    const password = randomBytes(24).toString('base64url')
    const path = 'rooms/' + roomId + '/answers/' + answerId
    await api('security/session', { ticket: runtime.createTicket() })
    await api('security/setup', { mode: 'password', password, encryptData: true, lockOnWindows: true })
    runtime.lock()
    await api(path + '/versions', undefined, 423)
    await api('security/unlock', { password })
    const before = await api<AnswerPreview>(path + '/versions?ordinal=3')
    assert.equal(before.current.id, ids[3])
    await api(path + '/select', {
      baseUpdated: before.updated,
      inputId: before.inputId,
      expectedVersionId: before.current.id,
      versionId: before.version.id,
    })
    runtime.lock()
    await api(path + '/versions', undefined, 423)
    for (const file of readdirSync(temp.path, { recursive: true, withFileTypes: true })) {
      if (!file.isFile()) continue
      const data = readFileSync(join(file.parentPath, file.name))
      assert.ok(!data.includes('SQLite format 3'))
      for (const saved of versions) assert.ok(!data.includes(saved.content))
    }
    await api('security/unlock', { password })
    const room = await api<Room>('rooms/' + roomId)
    assert.equal(room.messages[1].content, versions[2].content)
    assert.equal(room.turnAssets, undefined)
    assert.equal(room.lastAnswerTokens?.count, 52)
    for (const [index, saved] of versions.entries()) {
      const detail = await api<AnswerPreview>(path + '/versions?ordinal=' + (index + 1))
      assert.deepEqual(detail.current, { id: ids[2], ordinal: 3, total: 4 })
      assert.deepEqual(detail.version, { ...saved, id: ids[index], ordinal: index + 1, total: 4 })
    }
    const receipts = await api<TokenReceipt[]>('rooms/' + roomId + '/receipts')
    assert.deepEqual(
      receipts.reverse().map((r) => r.answerVersionId),
      ids,
    )
  } finally {
    await server[Symbol.asyncDispose]()
    runtime.close()
  }
})
