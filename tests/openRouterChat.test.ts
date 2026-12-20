import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { consentScope } from '../shared/models/modelRoutes.ts'
import { createApp } from '../server/app.ts'
import { DEFAULT_URLS } from '../server/models/providers.ts'
import { seeds } from '../server/storage/seeds.ts'

function stream(...packets: object[]) {
  const events = packets.map((p) => 'data: ' + JSON.stringify(p) + '\n\n').join('')
  return new Response(events + 'data: [DONE]\n\n', { headers: { 'Content-Type': 'text/event-stream' } })
}
const delta = (content: string) => ({ choices: [{ delta: { content } }] })
const memory = (summary: string) => stream(delta(JSON.stringify({ summary, facts: [], relations: [] })))

test('failed OpenRouter retries preserve the last answer, memory and history', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'echo-openrouter-'))
  const { app, db, jobs } = createApp(dir)
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    await server[Symbol.asyncDispose]()
    db.db.close()
    await rm(dir, { recursive: true, maxRetries: 3 })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const chat = {
    ...db.settings.chat,
    provider: 'openrouter' as const,
    baseUrl: DEFAULT_URLS.openrouter,
    model: 'vendor/writer',
    apiKey: 'mock-key',
  }
  const settings = { ...db.settings, chat, interval: 1, separate: false }
  db.saveSettings({ ...settings, externalConsent: consentScope(settings) })
  db.saveBot(seeds[0])
  const { id, count } = db.start(seeds[0])
  const sendUrl = `http://127.0.0.1:${address.port}/api/rooms/${id}/send`
  const localFetch = globalThis.fetch
  const replies = [
    stream(delta('기존 답변')),
    memory('기존 기록'),
    stream(delta('미완성'), { choices: [{ delta: {}, finish_reason: 'error' }] }),
    stream(delta('미완성'), { error: { code: 429, message: 'private-marker' } }),
    stream(
      { choices: [{ delta: { reasoning: 'private-marker' }, finish_reason: 'length' }] },
      {
        choices: [],
        usage: { completion_tokens: 3072, completion_tokens_details: { reasoning_tokens: 3070 } },
      },
    ),
    stream(delta('새 답변')),
    memory('새 기록'),
  ]
  const router = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, DEFAULT_URLS.openrouter + '/chat/completions')
    const reply = replies.shift()
    assert.ok(reply)
    return reply
  })
  async function send(retry: boolean) {
    const res = await localFetch(sendUrl, {
      method: 'POST',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ count: retry ? count + 2 : count, content: retry ? '' : '입력', retry }),
    })
    assert.equal(res.status, 200)
    const body = await res.text()
    assert.doesNotMatch(body, /private-marker|mock-key/)
    return JSON.parse(body.trim().split('\n').at(-1)!)
  }
  const feedUrl = `http://127.0.0.1:${address.port}/api/jobs?feed=1`
  assert.equal(jobs.feedSnapshot().router.completed, 0)
  assert.deepEqual(await send(false), { done: true })
  // Answer and automatic memory are separate calls. Polling clients see
  // the same change counter even if they missed both streaming events.
  assert.equal((await (await localFetch(feedUrl)).json()).router.completed, 2)
  const saved = db.room(id)
  const history = db.history('room:' + id)
  assert.equal(saved.last, '기존 답변')
  assert.equal(saved.memory.summary, '기존 기록')
  for (const hint of [/오류|실패|중단/, /429/, /추론.*출력 한도|출력 한도.*추론/]) {
    const calls = router.mock.callCount()
    const { error } = await send(true)
    assert.match(error, hint)
    assert.equal(router.mock.callCount(), calls + 1)
    assert.equal(jobs.feedSnapshot().router.completed, calls + 1)
    assert.equal(jobs.snapshot()[0].saved, false)
    assert.deepEqual(db.room(id), saved)
    assert.deepEqual(db.history('room:' + id), history)
  }
  assert.deepEqual(await send(true), { done: true })
  const updated = db.room(id)
  assert.equal(updated.count, saved.count)
  assert.equal(updated.last, '새 답변')
  assert.equal(updated.memory.summary, '새 기록')
  assert.equal(replies.length, 0)
  assert.equal(jobs.feedSnapshot().router.completed, 7)
})
