import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createServer, type Server, type ServerResponse } from 'node:http'
import { json } from 'node:stream/consumers'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import test, { type TestContext } from 'node:test'
import { jobModels, type Job } from '../shared/jobs.ts'
import { defaultRoomModels } from '../shared/models/roomModels.ts'
import type { Room, Settings } from '../shared/types.ts'
import { createApp } from '../server/app.ts'
import { JobManager } from '../server/chat/jobs.ts'
import { seeds } from '../server/storage/seeds.ts'

async function listen(server: Server) {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const info = server.address()
  assert.ok(info && typeof info === 'object')
  return 'http://127.0.0.1:' + info.port
}
async function until(check: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 300; i++) {
    if (await check()) return
    await delay(10)
  }
  assert.fail('State did not arrive')
}
const chunk = (content: string) => 'data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n'
const recorded = JSON.stringify({
  summary: '첫 기록',
  facts: [{ content: '신호를 수신함', keywords: ['신호'] }],
  relations: [{ from: '유진', to: '이루나', label: '동료', detail: '신호 확인' }],
})
async function fixture(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'echo-job-'))
  await writeFile(join(dir, 'initial-library.json'), JSON.stringify([seeds[0]]))
  const { app, db } = createApp(dir)
  const echo = createServer(app)
  const responses: ServerResponse[] = []
  const calls: { model: string; messages: { content: string }[] }[] = []
  const model = createServer(async (req, res) => {
    calls.push((await json(req)) as (typeof calls)[number])
    responses.push(res)
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(chunk(calls.at(-1)?.model === 'writer' ? '중간' : ''))
  })
  const api = (await listen(echo)) + '/api/'
  const baseUrl = (await listen(model)) + '/v1'
  t.after(async () => {
    for (const server of [echo, model]) {
      server.closeAllConnections()
      await server[Symbol.asyncDispose]()
    }
    db.db.close()
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  const req = (path: string, body?: unknown) =>
    fetch(
      api + path,
      body === undefined
        ? {}
        : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    )
  async function read<T = Room>(path: string, body?: unknown): Promise<T> {
    const response = await req(path, body)
    const data = await response.json()
    assert.ok(response.ok, data.error)
    return data
  }
  const settings: Settings = {
    ...db.settings,
    separate: true,
    interval: 1,
    userName: '유진',
    chat: { ...db.settings.chat, model: 'writer', baseUrl },
    memory: { ...db.settings.memory, model: 'recorder', baseUrl },
  }
  await read('settings', settings)
  const create = () => read('bots/' + seeds[0].id + '/rooms', {})
  const room = await create()
  const path = 'rooms/' + room.id
  const send = (dest = room) =>
    read<Job>('rooms/' + dest.id + '/send', {
      count: dest.count,
      jobId: randomUUID(),
      retry: false,
      background: true,
      content: '첫 입력',
    })
  const jobs = () => read<Job[]>('jobs')
  const stage = (state: string, id = room.id) =>
    until(async () => (await jobs()).some((j) => j.roomId === id && j.stage === state))
  async function reply(n: number, value: string) {
    await until(() => responses.length > n)
    responses[n].end(chunk(value) + 'data: [DONE]\n\n')
  }
  return { db, req, read, create, room, path, send, jobs, stage, reply, calls, settings, responses }
}

test('job model labels distinguish configured, waiting, and actually requested stages', () => {
  const old: Job = {
    id: 'old',
    roomId: 'sample',
    kind: 'send',
    stage: 'done',
    queued: false,
    saved: true,
    baseCount: 0,
    started: 1,
    chatModel: 'writer',
    memoryModel: 'recorder',
  }
  assert.match(jobModels(old), /요청 여부 미기록/)
  assert.equal(jobModels({ ...old, requested: ['answer'] }), '대화 writer')
  assert.equal(jobModels({ ...old, requested: ['answer', 'memory'] }), '대화 writer · 기억 recorder')
  assert.equal(jobModels({ ...old, kind: 'summary', requested: ['memory'] }), '기억 recorder')
  assert.match(
    jobModels({ ...old, stage: 'memory', queued: true, requested: ['answer'] }),
    /recorder \(대기\)/,
  )
  assert.equal(jobModels({ ...old, stage: 'stopped', saved: false, requested: [] }), '모델 요청 없음')
})

test('a stale editor cannot replace newer room records or enqueue a summary', async (t) => {
  const { req, room, path, calls, jobs } = await fixture(t)
  for (const operation of ['edit', 'prefs', 'memory', 'summarize']) {
    const rejected = await req(path + '/' + operation, { baseUpdated: room.updated - 1, background: true })
    assert.equal(rejected.status, operation === 'prefs' || operation === 'memory' ? 409 : 400)
    assert.match((await rejected.json()).error, /변경되었습니다/)
  }
  assert.deepEqual(await jobs(), [])
  assert.equal(calls.length, 0)
})

test('an empty library can opt into one example without calling any model', async (t) => {
  const { db, req, read, room, path, calls } = await fixture(t)
  assert.equal((await req('example', {})).status, 400)
  await read(path + '/delete', { baseUpdated: room.updated })
  await read('bots/' + room.botId + '/delete', { baseUpdated: db.workCard(room.botId).updated })
  const { id } = await read<{ id: string }>('example', {})
  assert.notEqual(id, seeds[0].id)
  assert.equal(db.library().bots.length, 1)
  assert.equal(db.library().rooms.length, 0)
  const example = await read('bots/' + id + '/rooms', {})
  assert.ok(example.messages.length)
  assert.equal((await req('example', {})).status, 400)
  assert.deepEqual(calls, [])
})

test('server restart marks interrupted jobs and never resends the prompt', async (t) => {
  const { db, room, create, calls } = await fixture(t)
  const second = await create()
  for (const [stage, target] of [
    ['answer', room],
    ['memory', second],
  ] as const) {
    const entry = { roomId: target.id, id: randomUUID(), stage, queued: true, saved: stage === 'memory' }
    db.db.prepare('INSERT INTO room_jobs VALUES(?,?)').run(target.id, JSON.stringify(entry))
  }
  const jobs = new JobManager(db).snapshot()
  assert.equal(jobs.length, 2)
  assert.ok(jobs.every((j) => j.stage === 'stopped' && !j.queued && j.ended))
  assert.match(jobs.find((j) => j.saved)?.issue ?? '', /대화는 저장/)
  assert.deepEqual(new JobManager(db).snapshot(), jobs)
  assert.deepEqual(calls, [])
})

test('failed commit rolls back the response and keeps the draft recoverable even when the journal fails', async (t) => {
  const { db, send, reply, room, jobs, stage } = await fixture(t)
  await send()
  db.db.exec(`
    CREATE TABLE bad_commit (id TEXT REFERENCES rooms(id) DEFERRABLE INITIALLY DEFERRED);
    CREATE TRIGGER reject_answer AFTER UPDATE ON room_jobs WHEN json_extract(new.body, '$.saved') = 1
      BEGIN INSERT INTO bad_commit VALUES ('missing'); END;
    CREATE TRIGGER reject_log BEFORE UPDATE ON room_jobs WHEN json_extract(new.body, '$.stage') = 'error'
      BEGIN SELECT RAISE(FAIL,'simulated disk error'); END;
  `)
  await reply(0, '답변')
  await stage('error')
  const [job] = await jobs()
  assert.equal(job.saved, false)
  assert.match(job.issue ?? '', /저장 공간/)
  assert.equal(db.room(room.id).count, room.count)
})

test('leaving a stream and reconnecting during both stages commits one answer and one memory snapshot with original settings', async (t) => {
  const { req, read, db, room, path, jobs, reply, stage, calls, settings } = await fixture(t)
  const stream = await req(path + '/send', { count: room.count, retry: false, content: '가입력' })
  const reader = stream.body!.getReader()
  assert.match(new TextDecoder().decode((await reader.read()).value), /중간/)
  await reader.cancel()
  const [job] = await jobs()
  assert.equal(job.text, '중간')
  assert.equal(job.stage, 'answer')
  assert.deepEqual(job.requested, ['answer'])
  const events = await req('jobs/events')
  const viewer = events.body!.getReader()
  assert.match(new TextDecoder().decode((await viewer.read()).value), /중간/)
  await viewer.cancel()
  assert.equal((await req(path + '/send', { count: room.count, retry: false, content: '두 번' })).status, 400)
  assert.equal((await req(path + '/delete', { baseUpdated: room.updated })).status, 400)
  const cast = await req(path + '/cast', { ids: ['second'], enabled: false, baseUpdated: room.updated })
  assert.equal(cast.status, 200)
  assert.deepEqual((await cast.json()).disabledCharacterIds, ['second'])
  await read('settings', {
    ...settings,
    memory: { ...settings.memory, model: 'other' },
    memoryPrompt: '바뀐 지침',
    interval: 0,
  })
  await reply(0, ' 답변')
  await stage('memory')
  assert.equal((await read(path)).last, '중간 답변')
  const again = await req('jobs/events')
  const next = again.body!.getReader()
  assert.match(new TextDecoder().decode((await next.read()).value), /"stage":"memory"/)
  await next.cancel()
  await reply(1, recorded)
  await stage('done')
  const end = await read(path)
  assert.equal((await read<{ router: { completed: number } }>('jobs?feed=1')).router.completed, 0)
  assert.deepEqual(
    calls.map((c) => c.model),
    ['writer', 'recorder'],
  )
  assert.doesNotMatch(calls[1].messages[0].content, /바뀐 지침/)
  assert.ok(!JSON.parse(calls[1].messages[1].content).participants.includes('제로'))
  assert.deepEqual(end.prefs.disabledCharacterIds, ['second'])
  assert.equal(end.count, room.count + 2)
  assert.equal(end.processed, end.count)
  assert.equal(end.memory.summary, '첫 기록')
  assert.equal(end.memory.relations[0].label, '동료')
  assert.equal(end.memory.facts.length, 1)
  assert.equal((await jobs())[0].text, undefined)
  assert.deepEqual((await jobs())[0].requested, ['answer', 'memory'])
  assert.doesNotMatch(
    JSON.stringify(db.db.prepare('SELECT body FROM room_jobs').all()),
    /가입력|중간 답변|apiKey|첫 기록/,
  )
})

for (const changed of [true, false]) {
  test(
    'enabling automatic recording mid-answer checks and reserves its connection, changed=' + changed,
    async (t) => {
      const { room, settings, read, req, send, path, reply, stage, jobs, calls } = await fixture(t)
      const initial = {
        ...settings,
        interval: 0,
        memory: { ...settings.memory, baseUrl: settings.memory.baseUrl + '/record' },
      }
      const next = { ...initial, memory: { ...initial.memory, baseUrl: initial.memory.baseUrl + '/other' } }
      await read('settings', initial)
      const selected = await read(path + '/prefs', {
        baseUpdated: room.updated,
        title: room.title,
        prefs: { ...room.prefs, models: defaultRoomModels(initial) },
      })
      await send()
      await until(() => calls.length === 1)
      if (changed) await read('settings', next)
      await read(path + '/prefs', {
        baseUpdated: selected.updated,
        title: room.title,
        prefs: { ...selected.prefs, memoryInterval: 1 },
      })
      await reply(0, '답변')
      await until(async () => calls.length > 1 || (await jobs())[0].stage === 'done')
      if (changed) {
        assert.equal(calls.length, 1)
        assert.match((await jobs())[0].issue ?? '', /연결/)
        assert.equal((await read(path)).processed, room.processed)
      } else {
        assert.equal((await req('settings', next)).status, 400)
        await reply(1, recorded)
        await stage('done')
        assert.equal((await read(path)).memory.summary, '첫 기록')
        await read('settings', next)
      }
      assert.equal((await read(path)).count, room.count + 2)
    },
  )
}

test('retry discards the superseded record but keeps edits saved while waiting for the new answer', async (t) => {
  const { room, req, read, send, stage, path, reply } = await fixture(t)
  await send()
  await reply(0, '원래 대답')
  await reply(1, recorded)
  await stage('done')
  const before = await read(path)
  assert.equal(before.memory.facts.length, 1)
  const retry = await req(path + '/send', {
    background: true,
    retry: true,
    content: '',
    count: before.count,
    baseUpdated: before.updated,
    retryMessageId: before.messageIds!.at(-1),
  })
  assert.equal(retry.status, 202)
  const saved = await read(path + '/memory', {
    baseUpdated: before.updated,
    processed: before.processed,
    memory: {
      ...before.memory,
      summary: '다시 생성 중에 쓴 메모',
      relations: [{ ...before.memory.relations[0], label: '사용자 지정' }],
    },
  })
  await reply(2, '다른 답변')
  await stage('memory')
  const committed = await read(path)
  assert.equal(committed.count, room.count + 2)
  assert.equal(committed.messages.at(-1)?.content, '중간다른 답변')
  assert.equal(committed.memory.facts.length, 0)
  assert.deepEqual(committed.memory.relations, saved.memory.relations)
  assert.equal(committed.memory.summary, saved.memory.summary)
  await reply(3, recorded)
  await stage('done')
  const after = await read(path)
  assert.equal(after.memory.summary, saved.memory.summary)
  assert.deepEqual(after.memory.relations, saved.memory.relations)
  assert.equal(after.processed, after.count)
})

test('stopping an old request cannot interrupt another. A cancelled queued room never takes a GPU slot', async (t) => {
  const { room, path, read, req, create, send, jobs, stage, reply, calls } = await fixture(t)
  const other = await create()
  const job = await send()
  const pending = await send(other)
  assert.ok(pending.queued)
  assert.equal((await req(path + '/stop', { jobId: pending.id })).status, 400)
  await read('rooms/' + other.id + '/stop', { jobId: pending.id })
  await stage('stopped', other.id)
  assert.deepEqual((await jobs()).find((x) => x.id === pending.id)?.requested, [])
  await reply(0, ' OK')
  await stage('memory')
  assert.equal((await jobs()).find((x) => x.id === job.id)?.saved, true)
  await read(path + '/stop', { jobId: job.id })
  await stage('stopped')
  assert.equal((await read(path)).count, room.count + 2)
  assert.equal((await read(path)).processed, room.processed)
  assert.ok(calls.every((c) => c.model !== 'writer' || c === calls[0]))
  assert.deepEqual(await read('rooms/' + other.id), other)
})

test('manual memory work survives disconnect; interrupted retry keeps the original answer', async (t) => {
  const { room, path, read, req, send, stage, reply, settings, jobs, calls } = await fixture(t)
  await read('settings', { ...settings, interval: 0 })
  await send()
  await reply(0, ' 원문')
  await stage('done')
  assert.deepEqual((await jobs())[0].requested, ['answer'])
  const original = await read(path)
  const retry = await read<Job>(path + '/send', {
    retry: true,
    content: '',
    count: original.count,
    background: true,
  })
  await until(() => calls.length === 2)
  await read(path + '/stop', { jobId: retry.id })
  await stage('stopped')
  assert.deepEqual(await read(path), original)
  const id = randomUUID()
  const accepted = await read<Job>(path + '/summarize', { jobId: id, background: true })
  assert.equal(accepted.stage, 'memory')
  assert.equal(accepted.kind, 'summary')
  await reply(2, recorded)
  await stage('done')
  const updated = await read(path)
  assert.equal(updated.count, room.count + 2)
  assert.equal(updated.processed, updated.count)
  assert.equal(updated.last, '중간 원문')
  assert.deepEqual((await jobs())[0].requested, ['memory'])
  assert.equal((await req(path + '/summarize', { jobId: id, background: true })).status, 400)
  assert.equal((await req(path + '/delete', { baseUpdated: room.updated })).status, 409)
  await read(path + '/delete', { baseUpdated: updated.updated })
  assert.equal((await jobs()).length, 0)
})

test('queue advances on stop, closing the page cannot block an independent room', async (t) => {
  const { room, create, path, stage, req, read, send, reply, calls, settings } = await fixture(t)
  await read('settings', { ...settings, interval: 0 })
  const other = await create()
  const a = await send()
  await until(() => calls.length === 1)
  assert.ok((await send(other)).queued)
  await req(path + '/stop', { jobId: a.id })
  await stage('stopped')
  await reply(1, ' 두번째')
  await stage('done', other.id)
  assert.deepEqual(await read(path), room)
  assert.equal((await read('rooms/' + other.id)).last, '중간 두번째')
})

test('a missed send is identified by room and job after a later send, summary and restart', async (t) => {
  const { db, read, req, send, path, jobs, settings, room, calls, stage, reply } = await fixture(t)
  const outcome = (id: string, roomId = room.id) => read('jobs?roomId=' + roomId + '&jobId=' + id)
  await read('settings', { ...settings, interval: 0 })
  const first = await send()
  await until(() => calls.length === 1)
  assert.deepEqual(await outcome(first.id), { status: 'running' })
  await reply(0, ' 답변')
  await stage('done')
  const saved = await read(path)
  // The second submission deliberately uses the same text.
  const second = await send(saved)
  await until(() => calls.length === 2)
  await read(path + '/stop', { jobId: second.id })
  await stage('stopped')
  await read(path + '/summarize', { background: true, baseUpdated: saved.updated })
  await reply(2, recorded)
  await stage('done')
  const latest = await read(path)
  assert.deepEqual(
    (await jobs()).map((j) => j.kind),
    ['summary'],
  )
  assert.deepEqual(await outcome(first.id), { status: 'saved' })
  assert.deepEqual(await outcome(second.id), { status: 'failed' })
  assert.deepEqual(await outcome(first.id, randomUUID()), { status: 'unknown' })
  assert.deepEqual(await outcome(randomUUID()), { status: 'unknown' })
  assert.equal((await req('jobs?jobId=invalid')).status, 400)
  const restarted = new JobManager(db)
  assert.deepEqual(restarted.outcome(room.id, first.id), { status: 'saved' })
  assert.deepEqual(restarted.outcome(room.id, second.id), { status: 'failed' })
  const repeated = await req(path + '/send', {
    count: latest.count,
    baseUpdated: latest.updated,
    retry: false,
    jobId: first.id,
    background: true,
    content: '첫 입력',
  })
  assert.equal(repeated.status, 400)
  assert.match((await repeated.json()).error, /이미 처리한 요청/)
  assert.equal(calls.length, 3)
  await read(path + '/delete', { baseUpdated: latest.updated })
  assert.deepEqual(await outcome(first.id), { status: 'unknown' })
  assert.equal(db.db.prepare('SELECT * FROM answer_outcomes').all().length, 0)
})
