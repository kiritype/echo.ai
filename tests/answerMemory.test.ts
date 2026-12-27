import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { applyObservations } from '../server/memory/facts.ts'
import { answerPreview } from '../server/storage/answerVersions.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { promotePerson } from '../server/works/promotePerson.ts'
import type { Memory } from '../shared/types.ts'

function story(t: TestContext, db?: Store) {
  const store = db ?? new Store(':memory:')
  if (!db) t.after(() => store.db.close())
  const bot = { ...seeds[0], characters: [], greeting: '첫 장면' }
  store.saveBot(bot)
  const { id } = store.start(bot)
  const current = () => store.room(id)
  const append = (answer: string) =>
    store.replaceAfter(id, current().count, [
      { role: 'user', content: '주위를 둘러본다.' },
      { role: 'assistant', content: answer },
    ])
  const retry = (content: string) => store.replaceAnswer(current(), { role: 'assistant', content }, {})
  function select(ordinal: number) {
    const room = current()
    const { version } = answerPreview(store.db, id, room.messageIds!.at(-1)!, ordinal)
    store.replaceAnswer(room, { role: 'assistant', content: version.content }, {}, version.id)
    return current()
  }
  function edit(change: Partial<Memory>) {
    const room = current()
    store.saveMemory(room, { memory: { ...room.memory, ...change }, processed: room.processed }, '직접 편집')
  }
  function recordName() {
    const room = current()
    const edge = {
      id: randomUUID(),
      from: '이슬',
      to: room.prefs.userName,
      label: '친구',
      detail: '등대에서 만났다.',
    }
    const chunk = { ...room.chunks!.at(-1)!, unregistered: ['이슬'] }
    store.saveMemory(
      room,
      { memory: { ...room.memory, relations: [edge] }, processed: room.count },
      '이름 관계',
      'model',
      [chunk],
    )
    return edge
  }
  return { store, bot, current, append, retry, select, edit, recordName }
}

test('replaying an edit on each version never moves it into an earlier branch or a deleted pair', (t) => {
  const { store, bot, current, append, retry, select, edit } = story(t)
  append('첫 답변')
  const prefix = current().count
  append('두 번째 A')
  retry('두 번째 B')
  edit({ summary: '두 번째 턴의 메모' })
  for (const n of [1, 2, 1]) {
    const room = select(n)
    assert.equal(room.memory.summary, '두 번째 턴의 메모')
    assert.equal(room.memoryPosition, room.count)
    assert.equal(store.create(bot, room, prefix).memory.summary, '')
  }
  const room = current()
  const deleted = store.deletePair(room, room.messageIds!.at(-2)!, room.messageIds!.at(-1)!)
  assert.equal(deleted.memory.summary, '')
})

test('removing an answer-only guest restores earlier relations to their original name-only binding', (t) => {
  const { store, current, append, retry, select, recordName } = story(t)
  append('이슬이 등대에 왔다.')
  const original = recordName()
  append('바다가 잔잔했다.')
  retry('이슬이 다가왔다.')
  const room = current()
  const chunk = {
    ...room.chunks!.at(-1)!,
    discoveries: [{ name: '이슬', role: '등대지기' }],
  }
  store.saveMemory(room, { memory: room.memory, processed: room.count }, '자동 등록', 'model', [chunk])
  const guest = current().prefs.guestCharacters![0]
  assert.equal(current().memory.relations[0].fromId, guest.id)
  const restored = select(1)
  assert.ok(!restored.prefs.guestCharacters?.length)
  assert.deepEqual(restored.memory.relations, [original])
  assert.deepEqual(restored.chunks![0].unregistered, ['이슬'])
})

test('deleting a replacement fact does not carry its automatic end date into the previous version', (t) => {
  const { store, current, append, retry, select, edit } = story(t)
  function observe(turn: number, content: string) {
    const room = current()
    const facts = applyObservations(
      room.memory.facts,
      [{ subject: '이슬', attribute: '거주지', content, keywords: [] }],
      {
        firstTurn: turn,
        throughTurn: turn,
        previousIds: [],
      },
    )
    store.saveMemory(room, { memory: { ...room.memory, facts }, processed: room.count }, '거주지', 'model')
  }
  append('이슬은 서울에 산다.')
  observe(1, '서울 거주')
  const original = current().memory.facts
  append('그곳에 계속 산다.')
  retry('부산으로 이사했다.')
  observe(2, '부산 거주')
  const [ended, replacement] = current().memory.facts
  assert.equal(ended.validUntil, 2)
  assert.equal(replacement.content, '부산 거주')
  edit({ facts: [ended] })
  assert.deepEqual(select(1).memory.facts, original)
})

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}

test('registering a speaker during retry keeps the profile without reviving the old relationship in auto memory', async (t) => {
  const parent = resolve(tmpdir())
  const dir = await mkdtemp(join(parent, 'echo-answer-memory-'))
  const echo = createApp(dir)
  const app = createServer(echo.app)
  let calls = 0
  const model = createServer((req, res) => {
    if (req.url !== '/v1/chat/completions' || ++calls > 2) return res.writeHead(404).end()
    req.resume()
    if (calls === 1) {
      // Only the summary was edited. Binding a profile to a name is not an edit to its relationship.
      const room = current()
      store.transaction(() =>
        promotePerson(store, room.id, {
          name: '이슬',
          subject: 'npc:이슬',
          target: 'room',
          description: '등대지기',
          baseUpdated: room.updated,
        }),
      )
      edit({ summary: '재생성 중 메모' })
    }
    const content =
      calls === 1
        ? '바다가 잔잔했다.'
        : JSON.stringify({
            chunks: [
              {
                turn: 1,
                summary: '잔잔한 바다',
                keywords: [],
                characters: [],
                facts: [],
                relations: [],
              },
            ],
          })
    res.setHeader('Content-Type', 'text/event-stream')
    res.end('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\ndata: [DONE]\n\n')
  })
  t.after(async () => {
    echo.resetApprovals()
    await app[Symbol.asyncDispose]()
    await model[Symbol.asyncDispose]()
    echo.db.db.close()
    assert.equal(dirname(dir), parent)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  const origin = await listen(app)
  const baseUrl = (await listen(model)) + '/v1'
  async function post(path: string, body: unknown) {
    const response = await fetch(origin + '/api/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(body),
    })
    const result = await response.text()
    assert.equal(response.status, 200, result)
    return result
  }
  const { settings } = echo.db.library()
  await post('settings', {
    ...settings,
    separate: true,
    interval: 1,
    chat: { ...settings.chat, baseUrl, model: 'writer' },
    memory: { ...settings.memory, baseUrl, model: 'recorder' },
  })
  const { store, current, append, recordName, edit } = story(t, echo.db)
  append('이슬이 등대에 왔다.')
  recordName()
  const before = current()
  const events = await post('rooms/' + before.id + '/send', {
    retry: true,
    content: '',
    count: before.count,
    baseUpdated: before.updated,
  })
  assert.match(events, /"done":true/)
  assert.doesNotMatch(events, /"warning"|"error"/)
  assert.equal(calls, 2)
  const saved = current()
  assert.equal(saved.processed, saved.count)
  assert.equal(saved.prefs.guestCharacters![0].name, '이슬')
  assert.equal(saved.memory.summary, '재생성 중 메모')
  assert.deepEqual(saved.memory.relations, [])
})
