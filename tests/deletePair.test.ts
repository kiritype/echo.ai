import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { lastPair, pairAt } from '../shared/chat/conversationPair.ts'
import { buildContext } from '../server/memory/memory.ts'
import { relationTimeline } from '../server/memory/relations.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { Memory, Room, Turn } from '../shared/types.ts'
import { summarizeReceipts, type TokenReceipt } from '../shared/chat/tokenReceipt.ts'

function pair(n: number): Turn[] {
  return [
    { role: 'user', content: '입력 ' + n },
    { role: 'assistant', content: '응답 ' + n },
  ]
}

function fixture(t: TestContext, count = 3, greeting = '시작') {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = { ...seeds[0], id: randomUUID(), greeting }
  store.saveBot(bot)
  const first = store.start(bot)
  const turns = Array.from({ length: count }, (_, i) => pair(i + 1)).flat()
  const copied = Object.fromEntries(turns.map((_, i) => [
    first.count + i,
    [{ path: '자료.png', url: '/uploads/v' + i + '.webp' }],
  ]))
  store.replaceAfter(first.id, first.count, turns, { copied })
  const room = store.room(first.id)
  const remove = (index: number, source = room) => {
    const { inputId, answerId } = pairAt(source, index)!
    return store.deletePair(source, inputId, answerId)
  }
  return { store, bot, room, remove }
}

for (const greeting of ['', '시작']) {
  test('remove one tail pair at a time, preserving IDs, assets and branches, greeting=' + !!greeting, (t) => {
    const { store, bot, room, remove } = fixture(t, 5, greeting)
    const branch = store.create(bot, room, room.count)
    let current = room
    for (let count = 5; count > 0; count--) {
      const pos = current.count - 2
      for (let i = 0; i < pos; i++) assert.equal(lastPair(current, i), undefined)
      assert.deepEqual(lastPair(current), pairAt(current, pos))
      assert.deepEqual(lastPair(current, pos), lastPair(current, pos + 1))
      const saved = remove(pos + (count % 2), current)
      assert.deepEqual(saved.messages, room.messages.slice(0, pos))
      assert.deepEqual(saved.messageIds, room.messageIds!.slice(0, pos))
      assert.equal(saved.count, pos)
      assert.equal(saved.last, saved.messages.at(-1)?.content ?? '')
      assert.ok(saved.updated > current.updated)
      assert.deepEqual(store.room(branch.id), branch)
      for (const [i, id] of saved.messageIds!.entries())
        assert.deepEqual(saved.turnAssets?.[i], room.turnAssets?.[room.messageIds!.indexOf(id)])
      assert.equal(Object.keys(saved.turnAssets ?? {}).length, count * 2 - 2)
      const positions = store.db.prepare('SELECT position FROM turns WHERE room_id=? ORDER BY position').all(room.id)
      assert.deepEqual(positions.map((r) => r.position), saved.messages.map((_, i) => i))
      assert.deepEqual(store.db.prepare('PRAGMA foreign_key_check').all(), [])
      assert.deepEqual(new Store(store.db).room(room.id), saved)
      assert.throws(() => remove(pos, current), /변경/)
      current = saved
    }
    assert.equal(lastPair(current), undefined)
    assert.deepEqual(current.messages, greeting ? [{ role: 'assistant', content: greeting }] : [])
  })
}

test('an incomplete tail never exposes an older pair for deletion', (t) => {
  const { store, room, remove } = fixture(t)
  store.replaceAfter(room.id, room.count, [pair(4)[0]])
  const current = store.room(room.id)
  assert.equal(lastPair(current), undefined)
  assert.equal(lastPair(current, room.count - 1), undefined)
  assert.throws(() => remove(room.count - 1, current), /마지막/)
  assert.deepEqual(store.room(room.id), current)
})

test('restore only a valid prefix, including pinned facts, both relations and a partially processed summary', (t) => {
  const { store, room, bot, remove } = fixture(t)
  const { id } = room
  const owner = 'room:' + id
  const earlier: Memory = {
    summary: '먼저 기록한 내용',
    facts: [{ id: randomUUID(), content: '고정 사실', keywords: [], pinned: true }],
    relations: [
      { id: randomUUID(), from: '가', to: '나', label: '친구', detail: '' },
      { id: randomUUID(), from: '나', to: '가', label: '동료', detail: '' },
    ],
  }
  store.saveMemory(room, { processed: 3, memory: earlier }, '이전 기록', 'model')
  const after = { ...earlier, summary: '미래 사건', relations: [], facts: [] }
  store.saveMemory(store.room(id), { processed: 3, memory: after }, '직접 수정')
  const latest = store.room(id)
  assert.equal(latest.memoryPosition, 7)
  const branch = store.create(bot, latest, latest.count)
  const before = store.history(owner)
  assert.throws(() => remove(4, latest), /마지막/)
  assert.deepEqual(store.room(id), latest)
  assert.deepEqual(store.history(owner), before)
  const saved = remove(6, latest)
  assert.equal(saved.processed, 3)
  assert.equal(saved.memoryPosition, 3)
  assert.deepEqual(saved.memory, earlier)
  assert.deepEqual(saved.messages.slice(saved.processed), pair(2))
  assert.ok(store.history(owner).some((h) => h.note === '직접 수정'))
  assert.ok(relationTimeline(store.db, id).every((r) => r.note !== '직접 수정'))
  assert.deepEqual(store.room(branch.id), branch)
  const next = store.create(bot, saved, saved.count)
  assert.equal(next.memory.summary, earlier.summary)
  assert.ok(!store.history('room:' + next.id).some((h) => h.note === '직접 수정'))
  const revisions = store.history(owner)
  assert.deepEqual(remove(3, saved).memory, earlier)
  assert.deepEqual(store.history(owner), revisions)
})

test('a removed widget cannot drive later state or triggers', (t) => {
  const { store, room, bot, remove } = fixture(t)
  const story = {
    ...bot, characters: [], images: [],
    components: [{ id: 'status', name: 'Status', description: '', code: 'function Status(){return <div/>}' }],
    stateWidget: { name: 'Status', keywordProps: ['place'] },
    lore: [{ id: 'state', title: '역', keywords: ['@station'], always: false, enabled: true, content: '승강장' }],
  }
  store.replaceAfter(room.id, 6, [{ role: 'assistant', content: '<Status place="@station" />' }])
  const updated = store.room(room.id)
  const preview = (r: Room) => buildContext(
    story, r.memory, [...r.messages, pair(4)[0]], { userName: '나', persona: '', contextSize: 16000 },
  )
  assert.deepEqual(preview(updated).activatedLore, ['state'])
  const saved = remove(5, updated)
  assert.deepEqual(preview(saved).activatedLore, [])
  assert.deepEqual(preview(saved).messages.slice(-3), [...pair(2), pair(4)[0]])
})

const receipt = (position: number, kind: TokenReceipt['kind'] = 'chat'): TokenReceipt => ({
  position, kind, at: 50, provider: 'lmstudio', model: 'demo', maxTokens: 128, estimatedInput: 24,
  usage: { input: 24, visible: position, output: position },
})

test('receipts preserve issued positions and totals while rebinding only unambiguous answers by UUID', (t) => {
  const { store, room, remove } = fixture(t, 4)
  const addOld = (r: TokenReceipt) =>
    store.db.prepare('INSERT INTO token_receipts(room_id, body) VALUES(?,?)').run(room.id, JSON.stringify(r))
  addOld(receipt(2))
  addOld(receipt(2)) // Ambiguous old requests must not claim the same answer.
  addOld(receipt(4))
  addOld(receipt(4, 'retry'))
  addOld(receipt(6))
  addOld(receipt(9))
  store.saveReceipt(room.id, receipt(8))
  store.saveReceipt(room.id, receipt(8, 'memory'))
  store.saveReceipt(room.id, { ...receipt(8, 'retry'), failed: true })
  const old = store.receipts(room.id)
  assert.equal(old[2].messageId, room.messageIds![8])
  assert.equal(old[4].messageId, room.messageIds![6])
  assert.equal(old.filter((r) => r.detached).length, 3)
  const saved = remove(8)
  const entries = store.receipts(room.id)
  assert.deepEqual(summarizeReceipts(entries), summarizeReceipts(old))
  assert.deepEqual(entries.map((r) => r.position), old.map((r) => r.position))
  assert.deepEqual(entries.filter((r) => !r.detached && r.messageId).map((r) => r.messageId), [
    saved.messageIds![6], saved.messageIds![4], saved.messageIds![4],
  ])
  assert.equal(entries.filter((r) => r.detached).length, 4)
  assert.equal(entries[0].messageId, undefined)
  assert.equal(entries[1].messageId, undefined)
  assert.equal(saved.lastAnswerTokens?.count, 6)
  const next = remove(5, saved)
  assert.equal(next.lastAnswerTokens?.count, 4)
  const first = remove(4, next)
  const prior = store.receipts(room.id)
  assert.deepEqual(summarizeReceipts(prior), summarizeReceipts(old))
  assert.deepEqual(prior.filter((r) => r.position === 4).map((r) => r.detached), [true, true])
  store.replaceAfter(room.id, first.count, pair(5))
  store.saveReceipt(room.id, receipt(4))
  const latest = store.room(room.id)
  assert.equal(store.receipts(room.id)[0].messageId, latest.messageIds![4])
  assert.notEqual(store.receipts(room.id)[0].messageId, next.messageIds![4])
})

test('latest lore counts follow the surviving answer and distinguish no record from zero', (t) => {
  const { store, room, remove } = fixture(t)
  const empty = { included: [], excluded: [] }
  store.saveReceipt(room.id, receipt(2))
  store.saveReceipt(room.id, { ...receipt(4), loreReport: empty })
  store.saveReceipt(room.id, {
    ...receipt(6),
    loreReport: {
      included: [{ id: 'person', title: '프로필', linked: true, tokens: 20, trigger: 'always' }],
      excluded: [{ id: 'map', title: '약도', trigger: 'input', reason: 'context' }],
    },
  })
  store.saveReceipt(room.id, { ...receipt(6, 'retry'), loreReport: empty, failed: true })
  store.saveReceipt(room.id, receipt(6, 'memory'))
  const latest = store.room(room.id)
  assert.deepEqual(latest.lastAnswerLore, { count: 0, linked: 1, excluded: 1 })
  const middle = remove(6, latest)
  assert.deepEqual(middle.lastAnswerLore, { count: 0, linked: 0, excluded: 0 })
  assert.equal(remove(4, middle).lastAnswerLore, undefined)
  assert.equal(store.receipts(room.id).find((r) => r.kind === 'chat' && r.position === 6)?.detached, true)
})

test('a failed tail deletion rolls back turns, images, metadata and receipt links together', (t) => {
  const { store, room, remove } = fixture(t)
  store.saveReceipt(room.id, receipt(6))
  const before = store.room(room.id)
  const old = store.receipts(room.id)
  store.db.exec("CREATE TRIGGER fail AFTER DELETE ON turns BEGIN SELECT RAISE(ABORT, 'aborted'); END")
  assert.throws(() => remove(5, before), /aborted/)
  assert.deepEqual(store.room(room.id), before)
  assert.deepEqual(store.receipts(room.id), old)
})

test('pair deletion rejects stale, missing, foreign, unordered and busy targets without calling a model', async (t) => {
  const { createApp } = await import('../server/app.ts')
  const { store, bot, room } = fixture(t)
  const dir = await mkdtemp(join(tmpdir(), 'echo-pair-'))
  const { app, jobs } = createApp(dir, { store })
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    await server[Symbol.asyncDispose]()
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const url = `http://127.0.0.1:${address.port}/api/rooms/${room.id}/delete-pair`
  const [first, firstInput, firstAnswer, middleInput, middleAnswer, inputId, answerId] = room.messageIds!
  const request = (patch: object = {}) => fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ inputId, answerId, baseUpdated: room.updated, ...patch }),
  })
  const other = store.create(bot, room, room.count)
  for (const earlier of [
    { inputId: firstInput, answerId: firstAnswer },
    { inputId: middleInput, answerId: middleAnswer },
  ]) {
    const response = await request(earlier)
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /마지막/)
    assert.deepEqual(store.room(room.id), room)
  }
  for (const invalid of [
    { baseUpdated: undefined }, { baseUpdated: room.updated - 1 }, { answerId: undefined },
    { inputId: first }, { inputId: answerId, answerId: inputId }, { answerId: middleAnswer },
    { inputId: answerId }, { answerId: other.messageIds![2] },
  ]) assert.equal((await request(invalid)).status, 400)
  for (const kind of ['summary', 'send'] as const) {
    let release!: () => void
    const wait = new Promise<void>((resolve) => { release = resolve })
    const { finished } = jobs.start(room, store.settings, kind, '', undefined, () => wait, String)
    try {
      assert.equal((await request()).status, 400)
    } finally {
      release()
      await finished
    }
  }
  assert.deepEqual(store.room(room.id), room)
  const applied = await request()
  assert.equal(applied.status, 200)
  const saved = await applied.json()
  assert.equal(saved.count, room.count - 2)
  assert.deepEqual(saved.messages.slice(1), [...pair(1), ...pair(2)])
  assert.equal((await request()).status, 400)
  assert.deepEqual(store.room(other.id), other)
  assert.deepEqual(store.receipts(room.id), [])
})

test('the delete prompt renders only escaped, paired text and warns about later manual changes', async (t) => {
  const { store, room } = fixture(t)
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { DeletePair } = await vite.ssrLoadModule('/src/chat/messages/DeletePair.tsx')
  store.saveMemory(room, { processed: 0, memory: room.memory }, '수동 수정')
  const saved = store.room(room.id)
  saved.messages[5].content = '<img src="https://example.invalid/a" />'
  saved.messages[6].content = '<Status place="여기" />'
  const render = (index: number) => renderToStaticMarkup(createElement(DeletePair, {
    selection: { room: saved, index }, stale: false, locked: false, close() {}, done() {},
  }))
  for (let i = 0; i < 5; i++) assert.equal(render(i), '')
  const dialog = render(6)
  assert.equal(render(5), dialog)
  assert.match(dialog, /마지막 입력과 답변을 삭제할까요/)
  assert.match(dialog, /직접 수정한 기록/)
  assert.match(dialog, /&lt;img/)
  assert.match(dialog, /&lt;Status/)
  assert.doesNotMatch(dialog, /<img|<iframe|<Status|입력 2|이후 대화/)
  assert.match(dialog, /채팅방과 앞선 대화는 유지/)
})
