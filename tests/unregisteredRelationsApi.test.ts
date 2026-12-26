import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { json } from 'node:stream/consumers'
import test from 'node:test'
import { createApp } from '../server/app.ts'
import { seeds } from '../server/storage/seeds.ts'
import type { Context, Library, RelationEvent, Room, Turn } from '../shared/types.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  return 'http://127.0.0.1:' + address.port
}

test('a new speaker gets one room-scoped relationship that the next chat and recording reuse after restart', async (t) => {
  const parent = resolve(tmpdir())
  const dir = await mkdtemp(join(parent, 'echo-relations-'))
  const replies: string[] = []
  const calls: { model: string; messages: Turn[] }[] = []
  const model = createServer(async (req, res) => {
    if (req.url !== '/v1/chat/completions' || !replies.length) return res.writeHead(404).end()
    calls.push((await json(req)) as (typeof calls)[number])
    const delta = { content: replies.shift() }
    res.setHeader('Content-Type', 'text/event-stream')
    res.end('data: ' + JSON.stringify({ choices: [{ delta }] }) + '\n\ndata: [DONE]\n\n')
  })
  const baseUrl = (await listen(model)) + '/v1'
  let echo = createApp(dir)
  let server = createServer(echo.app)
  let origin = await listen(server)
  async function close() {
    echo.resetApprovals()
    await server[Symbol.asyncDispose]()
    echo.db.db.close()
  }
  t.after(async () => {
    await close()
    await model[Symbol.asyncDispose]()
    assert.equal(dirname(dir), parent)
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  async function request(path: string, body?: unknown) {
    const response = await fetch(origin + '/api/' + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin },
      body: JSON.stringify(body),
    })
    const text = await response.text()
    assert.equal(response.status, 200, text)
    return text
  }
  const api = async <T = Room>(path: string, body?: unknown): Promise<T> =>
    JSON.parse(await request(path, body))

  const story = seeds[0]
  echo.db.saveBot(story)
  const { settings } = await api<Library>('library')
  await api('settings', {
    ...settings,
    separate: true,
    interval: 1,
    chat: { ...settings.chat, baseUrl, model: 'writer' },
    memory: { ...settings.memory, baseUrl, model: 'recorder' },
  })
  const open = () => api('bots/' + story.id + '/rooms', {})
  const initial = await open()
  const path = 'rooms/' + initial.id
  const first = { from: '라온', to: initial.prefs.userName, label: '경계', detail: '신분을 의심한다.' }
  const next = { ...first, label: '신뢰', detail: '등대 열쇠를 맡겼다.' }
  async function exchange(room: Room, content: string, answer: string, relation: typeof first) {
    const chunk = {
      turn: 1,
      summary: '등대 앞에서 대화를 나눴다.',
      keywords: ['등대'],
      characters: ['라온'],
      facts: [],
      relations: [relation],
    }
    replies.push(answer, JSON.stringify({ chunks: [chunk] }))
    const events = await request(path + '/send', { count: room.count, content, retry: false })
    assert.match(events, /"done":true/)
    assert.doesNotMatch(events, /"warning"|"error"/)
    return api(path)
  }

  const met = await exchange(
    initial,
    '등대에 들어간다.',
    '등대지기 라온이 앞을 막고 신분증을 요구했다.',
    first,
  )
  assert.equal(met.memory.relations.length, 1)
  const [saved] = met.memory.relations
  const [guest] = met.prefs.guestCharacters!
  assert.equal(guest.name, '라온')
  assert.equal(guest.firstSeenTurn, 1)
  assert.equal(guest.role, '등대지기')
  assert.deepEqual(saved, { id: saved.id, ...first, fromId: guest.id })
  assert.deepEqual(met.chunks?.[0].relations, [first])
  await close()
  echo = createApp(dir)
  server = createServer(echo.app)
  origin = await listen(server)
  const reopened = await api(path)
  assert.deepEqual(reopened.memory.relations, [saved])
  const trusted = await exchange(
    reopened,
    '신분증을 보여준다.',
    '**라온** | "믿을 만한 분이군요. 이 열쇠를 맡아주세요."',
    next,
  )
  assert.deepEqual(
    calls.map((c) => c.model),
    ['writer', 'recorder', 'writer', 'recorder'],
  )
  assert.ok(calls[2].messages[0].content.includes('라온 → ' + first.to + ' · 경계'))
  assert.deepEqual(JSON.parse(calls[3].messages[1].content).previousRelations, [first])
  assert.deepEqual(trusted.prefs.guestCharacters, [guest])
  const updated = { id: saved.id, ...next, fromId: guest.id }
  assert.deepEqual(trusted.memory.relations, [updated])
  const history = () => api<RelationEvent[]>(path + '/relations')
  assert.deepEqual(
    (await history()).map((e) => [e.turn, e.previous, e.current]),
    [
      [2, saved, updated],
      [1, null, saved],
    ],
  )
  const preview = (room: Room) => api<Context>('rooms/' + room.id + '/context', { content: '라온을 본다.' })
  assert.ok((await preview(trusted)).system.includes('라온 → ' + first.to + ' · 신뢰'))
  const other = await open()
  assert.deepEqual(other.memory.relations, [])
  assert.ok(!other.prefs.guestCharacters?.length)
  assert.doesNotMatch((await preview(other)).system, /라온 →/)
  assert.deepEqual(echo.db.bot(story.id).characters, story.characters)

  const removeLast = (room: Room) =>
    api(path + '/delete-pair', {
      inputId: room.messageIds!.at(-2),
      answerId: room.messageIds!.at(-1),
      baseUpdated: room.updated,
    })
  const restored = await removeLast(trusted)
  assert.deepEqual(restored.memory.relations, [saved])
  assert.deepEqual(
    (await history()).map((e) => e.current),
    [saved],
  )
  assert.ok((await preview(restored)).system.includes('라온 → ' + first.to + ' · 경계'))
  const empty = await removeLast(restored)
  assert.ok(!empty.prefs.guestCharacters?.length)
  assert.deepEqual(empty.memory.relations, [])
  assert.deepEqual(await history(), [])
  assert.doesNotMatch((await preview(empty)).system, /라온 →/)
})
