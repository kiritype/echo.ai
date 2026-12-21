import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { Store } from '../server/storage/store.ts'
import { pairAt } from '../shared/chat/conversationPair.ts'
import { sceneStatus } from '../shared/chat/sceneStatus.ts'
import {
  after,
  before,
  indexRecent,
  latest,
  withPage,
  type RecentRoom,
} from '../shared/chat/transcriptPage.ts'
import { completedTurns, type Bot, type Turn } from '../shared/types.ts'
import { widgetInputs } from '../shared/widgets/widgetParser.ts'

function fixture(t: TestContext, greeting = '') {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const bot: Bot = {
    id: randomUUID(),
    title: '긴 대화',
    prompt: '안내',
    tags: [],
    description: '',
    cover: '',
    greeting,
    characters: [],
    images: [],
    lore: [],
    components: [{ id: 'status', name: 'Status', code: 'function Status(){return <div/>}', description: '' }],
  }
  db.saveBot(bot)
  const { id, count } = db.start(bot)
  return { db, bot, id, count }
}
function exchanges(n: number) {
  return Array.from({ length: n }, (_, i): Turn[] => [
    { role: 'user', content: '질문 ' + (i + 1) },
    { role: 'assistant', content: '답변 ' + (i + 1) },
  ]).flat()
}

test('short rooms, openings, exact page boundaries and unfinished inputs keep their absolute positions', (t) => {
  for (const opening of [false, true]) {
    const { db, id, count } = fixture(t, opening ? '시작' : '')
    assert.equal(count, Number(opening))
    for (const turns of [0, 1, 19, 20, 21, 39, 40, 41, 67]) {
      for (const pending of [false, true]) {
        const messages = exchanges(turns)
        if (pending) messages.push({ role: 'user', content: '미완성' })
        db.replaceAfter(id, count, messages)
        const full = db.room(id)
        const recent = db.recentRoom(id)
        const range = latest(full.count, opening, pending)
        assert.deepEqual(recent.messages, full.messages.slice(range.start))
        assert.deepEqual(recent.chunks, full.chunks?.slice(-20))
        if (turns <= 20) assert.deepEqual(recent, full)
        let reading = indexRecent(recent)
        assert.equal(completedTurns(reading.messages), turns)
        let cursor = range.start
        while (cursor > 0) {
          const { start, end } = before(cursor, opening)
          reading = withPage(reading, db.roomPage(id, full.updated, start, end))
          cursor = start
        }
        assert.deepEqual(reading.messages, full.messages)
        assert.deepEqual(reading.messageIds, full.messageIds)
        const ids: string[] = []
        while (cursor < full.count) {
          const { start, end } = after(cursor, full.count, opening)
          ids.push(...db.roomPage(id, full.updated, start, end).messageIds!)
          cursor = end
        }
        assert.deepEqual(ids, full.messageIds)
      }
    }
  }
})

test('old scenes, original turn IDs, pins, sources and snapshots survive a direct jump', (t) => {
  const { db, bot, id, count } = fixture(t, '시작')
  const messages = exchanges(73)
  messages[9].content = '<Status place="역" />'
  messages[131].content = '<Status place='
  const copied = { 10: [{ path: 'scene.webp', url: '/art/scene.webp' }] }
  db.replaceAfter(id, count, messages, { copied })
  const original = db.room(id)
  const pair = pairAt(original, 10)!
  db.showSources(id, pair.answerId, { sources: [{ uri: 'https://example.org', title: '검색 결과' }] })
  db.setTurnRecall(original, pair.answerId, 'pin')
  const recent = db.recentRoom(id)
  assert.equal(recent.turnAssets, undefined)
  assert.equal(recent.searchAttributions, undefined)
  const reading = indexRecent(recent)
  const scene = sceneStatus(reading.messages, bot.components, 'Status', widgetInputs)
  assert.equal(scene?.place, '역')
  assert.equal(scene?.turn, 5)
  assert.equal(scene?.index, 10)
  assert.equal(pairAt(reading, 10), undefined)
  const page = db.roomPage(id, recent.updated, 0, 41)
  const loaded = withPage(reading, page)
  assert.deepEqual(pairAt(loaded, 10), pair)
  assert.deepEqual(loaded.turnAssets, copied)
  assert.equal(loaded.turnRecall?.[pair.answerId], 'pin')
  assert.equal(loaded.searchAttributions?.[pair.answerId].sources[0].title, '검색 결과')
  assert.throws(() => withPage(reading, { ...page, updated: recent.updated + 1 }), /변경/)
  assert.deepEqual(db.create(bot, db.room(id), 11).messages, original.messages.slice(0, 11))
})

test('entry and refresh transfer just 20 exchanges in a 1,000-turn room, with bounded, revision-checked paging', async (t) => {
  const { db, id, count } = fixture(t, '시작')
  db.replaceAfter(id, count, exchanges(1000))
  const dir = await mkdtemp(join(tmpdir(), 'echo-pages-'))
  const { app } = createApp(dir, { store: db })
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    server.close()
    assert.equal(dirname(dir), tmpdir())
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const url = 'http://127.0.0.1:' + address.port + '/api/rooms/' + id
  const recent = (await (await fetch(url + '?view=recent')).json()) as RecentRoom
  const full = (await (await fetch(url)).json()) as RecentRoom
  assert.equal(full.messages.length, 2001)
  assert.equal(recent.messages.length, 40)
  assert.equal(recent.chunks?.[0].turn, 981)
  assert.ok(JSON.stringify(recent).length < JSON.stringify(full).length / 10)
  const page = url + '?view=page&updated=' + recent.updated + '&start=0&end='
  assert.equal((await fetch(page + '41')).status, 200)
  assert.equal((await fetch(page + '42')).status, 400)
  db.replaceAfter(id, full.count, exchanges(1))
  assert.equal((await fetch(page + '41')).status, 409)
  const refreshed = (await (await fetch(url + '?view=recent')).json()) as RecentRoom
  assert.equal(refreshed.count, 2003)
  assert.equal(refreshed.messages.length, 40)
  assert.equal(refreshed.chunks?.at(-1)?.turn, 1001)
  const prefs = { ...refreshed.prefs, fontSize: 21 }
  const edit = () =>
    fetch(url + '/prefs?view=changes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: '읽는 방', prefs, baseUpdated: refreshed.updated }),
    })
  const result = await edit()
  assert.equal(result.status, 200)
  const changes = await result.json()
  assert.deepEqual(Object.keys(changes).sort(), ['prefs', 'title', 'updated'])
  assert.equal(changes.prefs.fontSize, 21)
  assert.equal(changes.title, '읽는 방')
  assert.equal(changes.updated, db.recentRoom(id).updated)
  assert.equal((await edit()).ok, false)
  assert.equal(db.room(id).messages.length, 2003)
  const library = 'http://127.0.0.1:' + address.port + '/api/library?view='
  const list = await (await fetch(library + 'cards')).json()
  assert.equal(list.bots[0].prompt, undefined)
  assert.equal(list.rooms[0].title, changes.title)
  const work = await (await fetch(library + 'work&id=' + recent.botId)).json()
  assert.equal(work.prompt, '안내')
  const versions = await (await fetch(library + 'versions&room=' + id)).json()
  assert.deepEqual(versions, {
    rooms: [{ id, botId: recent.botId, updated: changes.updated }],
    bots: [{ id: recent.botId, updated: work.updated }],
  })
  const summaryLength = changes.prefs.summaryLength === 200 ? 500 : 200
  const changed = await fetch(url + '/prefs?view=changes', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      title: changes.title,
      prefs: { ...changes.prefs, summaryLength },
      baseUpdated: changes.updated,
    }),
  })
  const resultWithChunks = await changed.json()
  assert.equal(resultWithChunks.messages, undefined)
  assert.equal(resultWithChunks.chunks.length, 20)
})
