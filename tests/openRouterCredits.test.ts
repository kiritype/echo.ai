import assert from 'node:assert/strict'
import { once } from 'node:events'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test, { type TestContext } from 'node:test'
import { createApp } from '../server/app.ts'
import { seeds } from '../server/storage/seeds.ts'
import { createOpenRouterCredits } from '../server/models/openRouterCredits.ts'
import { DEFAULT_URLS } from '../server/models/providers.ts'
import { routerTargets } from '../shared/models/openRouterCredits.ts'
import type { UsageEntry } from '../shared/securityTypes.ts'
import { keyMask, type ModelConfig, type Settings } from '../shared/types.ts'

const chat: ModelConfig = {
  provider: 'openrouter',
  baseUrl: DEFAULT_URLS.openrouter,
  apiKey: 'mock-chat',
  model: 'company/chat',
  temperature: 1,
  maxTokens: 1024,
}
const memory = { ...chat, apiKey: 'mock-memory', model: 'company/memory' }
const legacy = { chat, memory, separate: false } as Settings

async function setup(t: TestContext) {
  const path = await mkdtemp(join(tmpdir(), 'echo-credits-'))
  const log: UsageEntry[] = []
  const { app, db } = createApp(path, { usage: (entry) => log.push(entry) })
  const server = app.listen(0, '127.0.0.1')
  t.after(async () => {
    await server[Symbol.asyncDispose]()
    db.db.close()
    await rm(path, { recursive: true, force: true })
  })
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const localFetch = globalThis.fetch
  const base = 'http://127.0.0.1:' + address.port + '/api/'
  const read = (room?: string) =>
    localFetch(
      base + 'openrouter/credits?connectionId=unused&apiKey=forged' + (room ? '&roomId=' + room : ''),
    )
  async function save(settings: Settings) {
    const response = await localFetch(base + 'settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    })
    const body = await response.json()
    assert.equal(response.status, 200, body.error)
    return body.settings as Settings
  }
  return { db, log, read, save }
}

test('the credits route uses active saved OpenRouter connections only, including masked and shared roles', async (t) => {
  const { db, log, read, save } = await setup(t)
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const key = new Headers(init.headers).get('authorization')!
    calls.push(key)
    assert.equal(url, 'https://openrouter.ai/api/v1/credits')
    assert.equal(init.redirect, 'error')
    assert.equal(init.cache, 'no-store')
    assert.ok(init.signal)
    assert.equal(init.body, undefined)
    if (key === 'Bearer mock-memory') return new Response('private-error', { status: 403 })
    return Response.json({
      data: { total_credits: 10, total_usage: 10.25, grant_credits: 8, grant_usage: 1.5, private: 'secret' },
    })
  })
  assert.deepEqual(await (await read()).json(), [])
  const settings = {
    ...db.settings,
    chat: { ...chat, connectionId: 'a' },
    memory: { ...memory, connectionId: 'b' },
    connections: [
      { ...chat, id: 'a', name: '첫 연결' },
      { ...memory, id: 'b', name: '두 번째' },
      { ...memory, id: 'unused', name: '미사용', apiKey: 'unassigned' },
    ],
    separate: true,
  }
  const masked = await save(settings)
  assert.equal(masked.chat.apiKey, keyMask)
  assert.deepEqual(routerTargets(masked), [
    { role: 'chat', name: '첫 연결', connectionId: 'a' },
    { role: 'memory', name: '두 번째', connectionId: 'b' },
  ])
  const response = await read()
  assert.equal(response.headers.get('cache-control'), 'no-store')
  const data = await response.json()
  assert.ok(data[0].checkedAt > 0)
  assert.deepEqual(data, [
    { connectionId: 'a', balanceUsd: -0.25, grantUsd: 6.5, checkedAt: data[0].checkedAt },
    { connectionId: 'b', error: 'auth' },
  ])
  await save({ ...masked, memory: { ...masked.chat, model: 'other/model' } })
  assert.equal((await (await read()).json()).length, 1)
  assert.deepEqual(calls, ['Bearer mock-chat', 'Bearer mock-memory', 'Bearer mock-chat'])
  assert.deepEqual(
    log.map((item) => item.role),
    ['credits', 'credits', 'credits'],
  )
  assert.doesNotMatch(JSON.stringify(log), /mock-|secret|private-error/)
})

test('legacy roles skip unassigned models, absent keys and untrusted destinations', async (t) => {
  const credits = createOpenRouterCredits()
  const mock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json({ data: { total_credits: 0, total_usage: 0 } }),
  )
  for (const patch of [{ model: ' ' }, { apiKey: '' }, { provider: 'custom' as const }])
    assert.deepEqual(await credits.read({ ...legacy, chat: { ...chat, ...patch } }), [])
  for (const patch of [{ baseUrl: 'https://example.net' }, { apiKey: keyMask }, { apiKey: 'oauth:pending' }])
    assert.deepEqual(await credits.read({ ...legacy, chat: { ...chat, ...patch } }), [
      { connectionId: 'legacy-chat', error: 'auth' },
    ])
  assert.equal(mock.mock.callCount(), 0)
  const [entry] = await credits.read({ ...legacy, separate: true, chat: { ...chat, model: '' } })
  assert.ok('balanceUsd' in entry)
  assert.deepEqual(entry, { connectionId: 'legacy-memory', balanceUsd: 0, checkedAt: entry.checkedAt })
  assert.equal(mock.mock.callCount(), 1)
})

test('room credits follow pinned roles and forget replaced keys even after a global switch', async (t) => {
  const { db, read, save } = await setup(t)
  db.saveBot(seeds[0])
  const original = await save({
    ...db.settings,
    chat: { ...chat, connectionId: 'a' },
    memory: { ...memory, connectionId: 'b' },
    connections: [
      { ...chat, id: 'a', name: '첫 연결' },
      { ...memory, id: 'b', name: '두 번째' },
    ],
    separate: true,
  })
  const room = db.start(seeds[0])
  const defaults = await save({ ...original, separate: false })
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    calls.push(new Headers(init.headers).get('authorization')!)
    return Response.json({ data: { total_credits: 5, total_usage: 2 } })
  })
  assert.equal((await (await read()).json()).length, 1)
  assert.equal((await (await read(room.id)).json()).length, 2)
  assert.deepEqual(calls, ['Bearer mock-chat', 'Bearer mock-chat', 'Bearer mock-memory'])
  const changed = {
    ...defaults,
    connections: defaults.connections!.map((c) => (c.id === 'b' ? { ...c, apiKey: 'replaced' } : c)),
  }
  assert.ok(createOpenRouterCredits().changed(defaults, changed))
  await save(changed)
  await read(room.id)
  assert.equal(calls.at(-1), 'Bearer replaced')
  await save({ ...changed, memory: changed.chat, connections: changed.connections.slice(0, 1) })
  assert.deepEqual(await (await read(room.id)).json(), [])
  assert.equal((await read('bad-id')).status, 400)
  assert.equal(calls.length, 5)
})

test('upstream errors and missing or invalid amounts never produce a fabricated zero or expose data', async (t) => {
  const credits = createOpenRouterCredits()
  const replies = [
    new Response('private', { status: 401 }),
    new Response('private', { status: 503 }),
    new Response('{"data":{"total_credits":1e999,"total_usage":12}}'),
    Response.json({ data: { total_credits: 5 } }),
    Response.json({ data: { total_credits: 10, total_usage: '5' } }),
    new Response('private'),
  ]
  t.mock.method(globalThis, 'fetch', async () => {
    if (!replies.length) throw Error('mock-chat')
    return replies.shift()!
  })
  for (const error of ['auth', ...Array(replies.length).fill('unavailable')])
    assert.deepEqual(await credits.read(legacy), [{ connectionId: 'legacy-chat', error }])
})

test('concurrent callers share a lookup, but a new charge forces a fresh request', async (t) => {
  const credits = createOpenRouterCredits()
  const release: ((value: Response) => void)[] = []
  t.mock.method(globalThis, 'fetch', () => new Promise<Response>((resolve) => release.push(resolve)))
  const first = credits.read(legacy)
  const second = credits.read(legacy)
  assert.equal(release.length, 1)
  credits.invalidate()
  const after = credits.read(legacy)
  assert.equal(release.length, 2)
  release[0](Response.json({ data: { total_credits: 8, total_usage: 2 } }))
  assert.deepEqual(await first, await second)
  const alsoAfter = credits.read(legacy)
  assert.equal(release.length, 2)
  release[1](Response.json({ data: { total_credits: 8, total_usage: 3 } }))
  const results = await after
  assert.deepEqual(results, await alsoAfter)
  assert.ok('balanceUsd' in results[0] && results[0].balanceUsd === 5)
})

test('replacing a saved key cancels old reads without reusing or exposing their balance', async (t) => {
  const { db, save, read } = await setup(t)
  await save({ ...db.settings, chat })
  let reply!: (value: Response) => void
  const first = new Promise<Response>((resolve) => {
    reply = resolve
  })
  let mark!: (signal: AbortSignal) => void
  const ready = new Promise<AbortSignal>((resolve) => {
    mark = resolve
  })
  t.mock.method(globalThis, 'fetch', async (_: string, init: RequestInit) => {
    if (new Headers(init.headers).get('authorization') === 'Bearer mock-chat') {
      mark(init.signal!)
      return first
    }
    return Response.json({ data: { total_credits: 10, total_usage: 1 } })
  })
  const old = read()
  const signal = await ready
  await save({ ...db.settings, chat: { ...chat, apiKey: 'replacement' } })
  reply(Response.json({ data: { total_credits: 999, total_usage: 1 } }))
  assert.equal(signal.aborted, true)
  assert.deepEqual(await (await old).json(), [])
  assert.equal((await (await read()).json())[0].balanceUsd, 9)
})
