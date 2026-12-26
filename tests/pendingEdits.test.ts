import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { createServer, type Server } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { json } from 'node:stream/consumers'
import test, { type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { seeds } from '../server/storage/seeds.ts'
import { running, type Job } from '../shared/jobs.ts'
import type { RoomPerson } from '../shared/characters/people.ts'
import type { Library, Memory, RelationEvent, Room } from '../shared/types.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  return 'http://127.0.0.1:' + address.port
}

const delta = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
type Request = { model: string; messages: { content: string }[] }
const wait = { interval: 10, timeout: 5000 }
const recording = (changes: { facts?: unknown[]; relations?: unknown[] } = {}) =>
  JSON.stringify({
    chunks: [
      {
        turn: 1,
        summary: '신호가 도착했다.',
        keywords: ['신호'],
        characters: ['이루나'],
        relations: [],
        facts: [],
        ...changes,
      },
    ],
  })

async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'echo-pending-edits-'))
  await writeFile(join(dir, 'initial-library.json'), JSON.stringify([seeds[0]]))
  const { app, db } = createApp(dir)
  const echo = createServer(app)
  const calls: (Request & { finish: (text: string) => void; interrupt: () => void })[] = []
  const model = createServer(async (req, res) => {
    const body = (await json(req)) as Request
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(delta(body.model === 'writer' ? '이루나가 ' : ''))
    calls.push({
      ...body,
      finish: (text) => res.end(delta(text) + 'data: [DONE]\n\n'),
      interrupt: () => res.end(),
    })
  })
  const api = (await listen(echo)) + '/api/'
  const baseUrl = (await listen(model)) + '/v1'
  const request = (path: string, body?: unknown) =>
    fetch(
      api + path,
      body === undefined
        ? {}
        : {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          },
    )
  async function read<T = Room>(path: string, body?: unknown): Promise<T> {
    const response = await request(path, body)
    const result = await response.json()
    assert.ok(response.ok, result.error)
    return result
  }
  const jobs = () => read<Job[]>('jobs')
  t.after(async () => {
    for (const job of (await jobs()).filter(running)) {
      await request('rooms/' + job.roomId + '/stop', { jobId: job.id })
    }
    for (const server of [echo, model]) {
      server.closeAllConnections()
      await server[Symbol.asyncDispose]()
    }
    db.db.close()
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  const { settings } = await read<Library>('library')
  await read('settings', {
    ...settings,
    userName: '유진',
    separate: true,
    interval: 1,
    chat: { ...settings.chat, baseUrl, model: 'writer' },
    memory: { ...settings.memory, baseUrl, model: 'recorder' },
  })
  const room = await read('bots/' + seeds[0].id + '/rooms', {})
  const path = 'rooms/' + room.id
  const send = (current: Room) =>
    read<Job>('rooms/' + current.id + '/send', {
      count: current.count,
      baseUpdated: current.updated,
      jobId: randomUUID(),
      background: true,
      retry: false,
      content: '신호를 확인한다.',
    })
  async function next(expected: 'writer' | 'recorder') {
    await t.waitFor(() => assert.ok(calls.length, expected), wait)
    const call = calls.shift()!
    assert.equal(call.model, expected)
    return call
  }
  const outcome = (job: Job) =>
    t.waitFor(async () => {
      const current = (await jobs()).find((j) => j.id === job.id)
      assert.ok(current && !running(current))
      return current
    }, wait)
  async function done(job: Job) {
    const result = await outcome(job)
    assert.equal(result.stage, 'done', result.issue)
    assert.equal(result.issue, undefined)
    return read('rooms/' + job.roomId)
  }
  const save = (current: Room, memory: Memory) =>
    read(path + '/memory', { baseUpdated: current.updated, processed: current.processed, memory })
  return { room, path, send, read, request, next, done, outcome, save }
}

test('editing room settings during a streamed answer affects the recorder and the next request', async (t) => {
  const { room, path, send, read, next, done, save } = await fixture(t)
  const job = await send(room)
  const writer = await next('writer')
  const prefs = {
    ...room.prefs,
    userName: '다온',
    persona: '심해 연구원',
    note: '잠수 기록 확인',
    notes: [{ id: randomUUID(), title: '임무', content: '표본 보존', enabled: true }],
    summaryGuide: '수심을 함께 기록한다.',
  }
  const edited = await read(path + '/prefs', { baseUpdated: room.updated, title: room.title, prefs })
  assert.equal(edited.prefs.persona, prefs.persona)
  const edge = { from: prefs.userName, to: '이루나', label: '조사 파트너', detail: '조사를 함께 맡았다.' }
  const fact = { content: '표본은 냉장 보관한다.', keywords: ['표본'] }
  const manual = await save(edited, {
    ...edited.memory,
    relations: [{ id: randomUUID(), toId: 'lead', ...edge }],
    facts: [{ id: randomUUID(), pinned: true, ...fact }],
  })
  const [event] = await read<RelationEvent[]>(path + '/relations')
  assert.deepEqual(event.current, manual.memory.relations[0])
  assert.match(writer.messages[0].content, /유진/)
  assert.doesNotMatch(
    writer.messages[0].content,
    /다온|심해 연구원|잠수 기록 확인|표본 보존|조사 파트너|냉장 보관/,
  )
  writer.finish('신호를 받았다.')
  const recorder = await next('recorder')
  assert.ok(recorder.messages[0].content.includes(prefs.summaryGuide))
  const input = JSON.parse(recorder.messages[1].content)
  assert.equal(input.userName, prefs.userName)
  assert.deepEqual(input.previousRelations, [edge])
  assert.deepEqual(input.previousFacts, [fact])
  recorder.finish(recording({ relations: [{ ...edge, label: '뒤늦은 제안' }] }))
  const saved = await done(job)
  assert.equal(saved.count, room.count + 2)
  assert.equal(saved.processed, saved.count)
  assert.deepEqual(saved.prefs, edited.prefs)
  assert.deepEqual(saved.memory, manual.memory)
  const second = await send(saved)
  const following = await next('writer')
  for (const text of [
    prefs.userName,
    prefs.persona,
    prefs.note,
    prefs.notes[0].content,
    edge.label,
    fact.content,
  ]) {
    assert.ok(following.messages[0].content.includes(text), text)
  }
  following.finish('기록을 남겼다.')
  const last = await next('recorder')
  last.finish(recording())
  await done(second)
})

test('a queued request keeps the submitted prompt and edits stay local to its room', async (t) => {
  const { room, path, read, send, next, outcome, done } = await fixture(t)
  const first = await send(room)
  await next('writer')
  const other = await read('bots/' + room.botId + '/rooms', {})
  const queued = await send(other)
  assert.ok(queued.queued)
  const prefs = { ...other.prefs, note: '예약 대화 메모', summaryGuide: '두 번째 방의 기록 기준' }
  await read('rooms/' + other.id + '/prefs', { baseUpdated: other.updated, title: other.title, prefs })
  await read(path + '/stop', { jobId: first.id })
  assert.equal((await outcome(first)).stage, 'stopped')
  const writer = await next('writer')
  assert.ok(!writer.messages[0].content.includes(prefs.note))
  writer.finish('신호를 확인했다.')
  const recorder = await next('recorder')
  assert.ok(recorder.messages[0].content.includes(prefs.summaryGuide))
  recorder.finish(recording())
  assert.equal((await done(queued)).prefs.note, prefs.note)
  assert.deepEqual(await read(path), room)
})

test('the latest room schedule controls automatic recording and an explicit summary remains editable', async (t) => {
  const { room, path, read, send, next, done, save } = await fixture(t)
  const job = await send(room)
  const writer = await next('writer')
  await read(path + '/prefs', {
    title: room.title,
    baseUpdated: room.updated,
    prefs: { ...room.prefs, memoryInterval: 0 },
  })
  writer.finish('신호를 확인했다.')
  const saved = await done(job)
  assert.equal(saved.processed, room.processed)
  const summary = await read<Job>(path + '/summarize', { baseUpdated: saved.updated, background: true })
  const recorder = await next('recorder')
  const edited = await save(saved, { ...saved.memory, summary: '직접 편집한 요약' })
  recorder.finish(JSON.stringify({ summary: '늦게 도착한 요약', facts: [], relations: [] }))
  const result = await done(summary)
  assert.equal(result.processed, saved.count)
  assert.deepEqual(result.memory, edited.memory)
})

test('a late recording respects edited facts and relations while keeping independent updates', async (t) => {
  const { room, path, send, read, next, done, save } = await fixture(t)
  const edge = { from: '이루나', to: '유진', label: '경계', detail: '처음 만났다.' }
  const state = { content: '이루나는 인턴이다.', subject: '이루나', attribute: '직업', keywords: ['신호'] }
  const before = await save(room, {
    summary: '',
    relations: [{ id: randomUUID(), fromId: 'lead', ...edge }],
    facts: [{ id: randomUUID(), pinned: false, ...state }],
  })
  const job = await send(before)
  const writer = await next('writer')
  writer.finish('신호를 확인하고 유진에게 송신기를 건넸다.')
  const recorder = await next('recorder')
  const input = JSON.parse(recorder.messages[1].content)
  assert.deepEqual(input.previousRelations, [edge])
  assert.deepEqual(input.previousFacts, [state])
  const pending = await read(path)
  const edited = await save(pending, {
    summary: '직접 기록한 사건',
    relations: [{ ...pending.memory.relations[0], label: '협력', detail: '직접 확인한 약속' }],
    facts: [{ ...pending.memory.facts[0], content: '이루나는 편성 담당자다.', pinned: true }],
  })
  const other = { from: '유진', to: '이루나', label: '감사', detail: '송신기를 받았다.' }
  const extra = {
    content: '유진은 송신기를 받았다.',
    keywords: ['송신기'],
    subject: '',
    attribute: '',
    previous: 0,
  }
  recorder.finish(
    recording({
      relations: [{ ...edge, label: '불신' }, other],
      facts: [{ ...state, content: '이루나는 기자다.', previous: 1 }, extra],
    }),
  )
  const saved = await done(job)
  assert.equal(saved.processed, saved.count)
  assert.deepEqual(
    saved.memory.relations.find((r) => r.from === edge.from),
    edited.memory.relations[0],
  )
  assert.equal(saved.memory.relations.find((r) => r.from === other.from)?.label, other.label)
  assert.deepEqual(
    saved.memory.facts.find((f) => f.id === edited.memory.facts[0].id),
    edited.memory.facts[0],
  )
  assert.ok(saved.memory.facts.some((f) => f.content === extra.content))
  assert.doesNotMatch(JSON.stringify(saved.memory), /기자다|불신/)
  assert.equal(saved.memory.summary, edited.memory.summary)
  assert.deepEqual(saved.chunks?.at(-1)?.relations, [other])
})

test('deleting a fact and a relation during recording also clears the stale chunk references', async (t) => {
  const { room, path, send, read, next, done, save } = await fixture(t)
  const edge = { from: '이루나', to: '유진', label: '동료', detail: '' }
  const state = {
    content: '이루나는 서울에 산다.',
    subject: '이루나',
    attribute: '거주지',
    keywords: ['서울'],
  }
  const before = await save(room, {
    ...room.memory,
    relations: [{ id: randomUUID(), fromId: 'lead', ...edge }],
    facts: [{ id: randomUUID(), pinned: true, ...state }],
  })
  const job = await send(before)
  const writer = await next('writer')
  writer.finish('유진에게 이사 소식을 알렸다.')
  const recorder = await next('recorder')
  const pending = await read(path)
  await save(pending, room.memory)
  recorder.finish(
    recording({
      relations: [{ ...edge, label: '친구' }],
      facts: [{ ...state, content: '이루나는 부산에 산다.', previous: 1 }],
    }),
  )
  const saved = await done(job)
  assert.equal(saved.processed, saved.count)
  assert.deepEqual(saved.memory, room.memory)
  assert.deepEqual(saved.chunks?.at(-1)?.relations, [])
  assert.deepEqual(saved.chunks?.at(-1)?.factIds, [])
  const [event] = await read<RelationEvent[]>(path + '/relations')
  assert.equal(event.current, null)
  assert.deepEqual(event.previous, before.memory.relations[0])
})

test('registering a room character during recording binds late relations to the same person', async (t) => {
  const { room, path, send, read, next, done, save } = await fixture(t)
  const edge = { from: '라온', to: '유진', label: '안내자', detail: '' }
  const before = await save(room, { ...room.memory, relations: [{ id: randomUUID(), ...edge }] })
  const job = await send(before)
  const writer = await next('writer')
  await read(path + '/cast', { baseUpdated: before.updated, ids: ['second'], enabled: false })
  writer.finish('라온과 유진에게 방송국을 소개했다.')
  const recorder = await next('recorder')
  assert.ok(!JSON.parse(recorder.messages[1].content).participants.includes('제로'))
  const pending = await read(path)
  const npc = (await read<RoomPerson[]>(path + '/people')).find((p) => p.kind === 'npc' && p.name === '라온')
  assert.ok(npc)
  const promoted = await read<{ id: string; room: Room }>(path + '/people/promote', {
    baseUpdated: pending.updated,
    target: 'room',
    subject: npc.subject,
    name: npc.name,
  })
  const guest = { ...promoted.room.prefs.guestCharacters![0], role: '방송국 안내' }
  const edited = await read(path + '/guests', {
    baseUpdated: promoted.room.updated,
    guestCharacters: [guest],
    guestImages: [],
  })
  const answerId = edited.messageIds!.at(-1)!
  await read(path + '/turn-recall', { baseUpdated: edited.updated, answerId, mode: 'pin' })
  const reverse = { from: '유진', to: '라온', label: '신뢰', detail: '길을 맡겼다.' }
  recorder.finish(recording({ relations: [{ ...edge, label: '친구' }, reverse] }))
  const saved = await done(job)
  assert.equal(saved.turnRecall?.[answerId], 'pin')
  assert.deepEqual(saved.prefs.disabledCharacterIds, ['second'])
  assert.deepEqual(saved.prefs.guestCharacters, [guest])
  assert.equal(saved.memory.relations.length, 2)
  assert.equal(saved.memory.relations.find((r) => r.from === npc.name)?.fromId, promoted.id)
  assert.equal(saved.memory.relations.find((r) => r.to === npc.name)?.toId, promoted.id)
  assert.ok(saved.chunks?.at(-1)?.participants?.some((p) => p.label === npc.name && p.id === promoted.id))
  assert.ok(!saved.chunks?.at(-1)?.unregistered?.includes(npc.name))
})

test('renaming the persona while the first relationship is pending never turns the old name into an NPC', async (t) => {
  const { room, path, send, read, next, done } = await fixture(t)
  const job = await send(room)
  const writer = await next('writer')
  writer.finish('유진에게 방송국을 소개했다.')
  const recorder = await next('recorder')
  const original = JSON.parse(recorder.messages[1].content).userName
  const pending = await read(path)
  assert.deepEqual(pending.memory.relations, [])
  const prefs = { ...pending.prefs, userName: '다온' }
  await read(path + '/prefs', { baseUpdated: pending.updated, title: pending.title, prefs })
  const edge = { from: original, to: '이루나', label: '신뢰', detail: '함께 방송국을 찾았다.' }
  recorder.finish(recording({ relations: [edge] }))
  const saved = await done(job)
  assert.equal(saved.prefs.userName, prefs.userName)
  const roster = await read<RoomPerson[]>(path + '/people')
  assert.ok(roster.some((p) => p.kind === 'persona' && p.name === prefs.userName))
  assert.ok(!roster.some((p) => p.name === original))
})

test('stale edits conflict while sends, retries, summaries and transcript changes stay locked', async (t) => {
  const { room, path, send, read, request, next, done, save } = await fixture(t)
  const job = await send(room)
  const writer = await next('writer')
  async function locked(current: Room) {
    const send = { count: current.count, background: true, content: '중복', retry: false }
    const actions: [string, object][] = [
      ['send', send],
      ['send', { ...send, retry: true, content: '' }],
      ['summarize', { background: true }],
      ['edit', { pos: current.count - 1, content: '변경할 원문' }],
      ['delete', {}],
    ]
    if (current.count > 1) {
      const [inputId, answerId] = current.messageIds!.slice(-2)
      actions.push(['delete-pair', { inputId, answerId }])
    }
    for (const [action, body] of actions) {
      const response = await request(path + '/' + action, { baseUpdated: current.updated, ...body })
      assert.equal(response.status, 400, action)
      assert.match((await response.json()).error, /생성 중/, action)
    }
    assert.deepEqual(await read(path), current)
  }
  const original = { baseUpdated: room.updated, title: room.title, prefs: room.prefs }
  const edited = await read(path + '/prefs', { ...original, prefs: { ...room.prefs, note: '최신 메모' } })
  assert.equal((await request(path + '/prefs', original)).status, 409)
  await locked(edited)
  writer.finish('신호를 확인했다.')
  const recorder = await next('recorder')
  const pending = await read(path)
  const stale = { baseUpdated: edited.updated, memory: edited.memory, processed: edited.processed }
  assert.equal((await request(path + '/memory', stale)).status, 409)
  const saved = await save(pending, { ...pending.memory, summary: '최신 요약' })
  assert.equal((await request(path + '/memory', { ...stale, baseUpdated: pending.updated })).status, 409)
  await locked(saved)
  recorder.finish(recording())
  const end = await done(job)
  assert.equal(end.prefs.note, '최신 메모')
  assert.equal(end.memory.summary, '최신 요약')
  assert.equal(end.count, room.count + 2)
})

for (const stage of ['writer', 'recorder'] as const) {
  for (const result of ['stopped', 'interrupted'] as const) {
    test('manual edits survive when the ' + stage + ' stream is ' + result, async (t) => {
      const { room, path, send, read, next, outcome, save } = await fixture(t)
      const job = await send(room)
      const writer = await next('writer')
      if (stage === 'recorder') writer.finish('대화를 마쳤다.')
      const stream = stage === 'writer' ? writer : await next('recorder')
      const pending = await read(path)
      const edited = await read(path + '/prefs', {
        baseUpdated: pending.updated,
        title: room.title,
        prefs: { ...room.prefs, note: '유지할 메모' },
      })
      const saved = await save(edited, { ...edited.memory, summary: '직접 남긴 요약' })
      if (result === 'stopped') await read(path + '/stop', { jobId: job.id })
      else stream.interrupt()
      const end = await outcome(job)
      assert.equal(end.stage, result === 'stopped' ? 'stopped' : stage === 'writer' ? 'error' : 'done')
      assert.equal(end.saved, stage === 'recorder')
      assert.ok(end.issue)
      assert.equal(saved.count, room.count + (stage === 'recorder' ? 2 : 0))
      assert.equal(saved.processed, room.processed)
      assert.deepEqual(await read(path), saved)
    })
  }
}
