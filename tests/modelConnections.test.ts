import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { once } from 'node:events'
import { createServer } from 'node:http'
import test, { type TestContext } from 'node:test'
import express from 'express'
import { Store } from '../server/storage/store.ts'
import { keyMask, type ModelConnection } from '../shared/types.ts'
import {
  activeModel,
  assign,
  connectedSettings,
  consentScope,
  runsLocally,
} from '../shared/models/modelRoutes.ts'
import { assertModelConsent, checkBusyConnections, resolveConfig } from '../server/models/connections.ts'
import { registerOpenRouter } from '../server/models/openRouter.ts'
import { DEFAULT_URLS, generate, inspectModels } from '../server/models/providers.ts'

const router: ModelConnection = {
  provider: 'openrouter',
  id: 'router',
  name: '라우터',
  baseUrl: DEFAULT_URLS.openrouter,
  apiKey: 'test-secret-router',
}

function open(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  return store
}

test('converting existing settings keeps credentials distinct even at the same endpoint, only in RAM', (t) => {
  const store = open(t)
  store.saveSettings({
    ...store.settings,
    chat: { ...store.settings.chat, model: 'writer', apiKey: 'test-secret-chat' },
    memory: { ...store.settings.memory, model: 'recorder', apiKey: 'test-secret-memory' },
    separate: true,
  })
  const draft = connectedSettings(store.library().settings)
  assert.equal(draft.connections.length, 2)
  assert.notEqual(draft.chat.connectionId, draft.memory.connectionId)
  store.saveSettings({
    ...draft,
    connections: [...draft.connections, router],
    chat: { ...draft.chat, apiKey: '' },
    memory: { ...draft.memory, apiKey: '' },
  })
  assert.equal(store.settings.chat.apiKey, 'test-secret-chat')
  assert.equal(store.settings.memory.apiKey, 'test-secret-memory')
  const visible = store.library().settings
  assert.deepEqual(
    visible.connections?.map((c) => c.apiKey),
    [keyMask, keyMask, keyMask],
  )
  assert.doesNotMatch(JSON.stringify(visible), /test-secret/)
  const probe = assign(visible.chat, visible.connections![2])
  assert.equal(resolveConfig(probe, store.settings, 'chat').apiKey, router.apiKey)
  assert.throws(() => resolveConfig({ ...probe, connectionId: 'other' }, store.settings, 'chat'), /API 키/)
  assert.throws(
    () => resolveConfig({ ...visible.chat, baseUrl: 'https://example.org/v1' }, store.settings, 'chat'),
    /API 키/,
  )
  const config = String(store.db.prepare('SELECT body FROM config WHERE id=1').get()?.body)
  assert.doesNotMatch(config, /test-secret/)
  assert.ok(!config.includes(keyMask))
  const restarted = new Store(store.db)
  assert.deepEqual(
    restarted.settings.connections?.map((c) => c.apiKey),
    ['', '', ''],
  )
  assert.equal(restarted.settings.chat.model, 'writer')
  assert.equal(restarted.settings.memory.model, 'recorder')
  assert.throws(() => assertModelConsent(restarted.settings, 'chat'), /API 키/)
})

test('only the connection in use is locked until pending requests finish', (t) => {
  const saved = connectedSettings(open(t).settings)
  const withRouter = { ...saved, connections: [...saved.connections, router] }
  const busy = (id: string) => id === router.id
  assert.throws(() => checkBusyConnections(withRouter, saved, busy), /처리 중/)
  for (const change of [
    { apiKey: '' },
    { baseUrl: 'https://example.org' },
    { provider: 'custom' as const },
  ]) {
    assert.throws(
      () =>
        checkBusyConnections(
          withRouter,
          { ...withRouter, connections: [...saved.connections, { ...router, ...change }] },
          busy,
        ),
      /처리 중/,
    )
  }
  checkBusyConnections(withRouter, saved, () => false)
  checkBusyConnections(withRouter, { ...withRouter, connections: [{ ...router, name: '새 이름' }] }, busy)
})

test('both mixed routes and shared roles require consent only for the active external roles and models', (t) => {
  const store = open(t)
  const draft = connectedSettings(store.settings)
  const local = { ...draft.chat, model: 'writer' }
  const remote = { ...assign(draft.memory, router), model: 'vendor/recorder' }
  for (const chat of [local, remote])
    for (const memory of [local, remote]) {
      const settings = { ...draft, connections: [...draft.connections, router], chat, memory, separate: true }
      const scope = consentScope(settings)
      assert.equal(!!scope, chat === remote || memory === remote)
      assert.doesNotMatch(scope, /test-secret/)
      for (const role of ['chat', 'memory'] as const) {
        if (runsLocally(activeModel(settings, role))) assertModelConsent(settings, role)
        else assert.throws(() => assertModelConsent(settings, role), /외부 전송/)
        assertModelConsent({ ...settings, externalConsent: scope }, role)
      }
    }
  const both = {
    ...draft,
    chat: remote,
    memory: local,
    separate: false,
    connections: [...draft.connections, router],
  }
  const approved = { ...both, externalConsent: consentScope(both) }
  const earlierConsent = JSON.stringify(
    ['chat', 'memory'].map((role) => [
      role, remote.connectionId, remote.provider, remote.baseUrl.trim(), remote.model.trim(),
    ]),
  )
  assert.throws(() => assertModelConsent({ ...both, externalConsent: earlierConsent }, 'chat'), /외부 전송/)
  for (const previous of ['recall-v1', 'recall-v2']) {
    const externalConsent = approved.externalConsent.replace('recall-v3', previous)
    assert.throws(() => assertModelConsent({ ...both, externalConsent }, 'chat'), /외부 전송/)
  }
  assertModelConsent(approved, 'memory')
  assert.throws(() => assertModelConsent({ ...approved, separate: true }, 'chat'), /외부 전송/)
  for (const change of [
    { model: 'vendor/b' },
    { connectionId: 'another' },
    { baseUrl: 'https://example.org/v1' },
  ]) {
    assert.throws(
      () => assertModelConsent({ ...approved, chat: { ...remote, ...change } }, 'memory'),
      /외부 전송/,
    )
  }
  store.saveSettings({ ...approved, chat: { ...remote, model: 'vendor/b' } })
  assert.equal(store.settings.externalConsent, undefined)
})

test('LM Studio native catalog distinguishes installed models, real instance IDs, and unknown fallback state', async (t) => {
  const cfg = { ...open(t).settings.chat, provider: 'lmstudio' as const, baseUrl: DEFAULT_URLS.lmstudio }
  const urls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    urls.push(String(url))
    if (urls.length === 1)
      return Response.json({
        models: [
          {
            type: 'llm',
            key: 'writer',
            loaded_instances: [{ id: 'writer-active', config: { context_length: 24576 } }],
          },
          { type: 'llm', key: 'small', loaded_instances: [] },
          { type: 'embedding', key: 'skip' },
        ],
      })
    if (urls.length === 2) return new Response(null, { status: 404 })
    return Response.json({ data: [{ id: 'fallback' }] })
  })
  assert.deepEqual(await inspectModels(cfg), [
    { id: 'writer-active', loaded: true, contextSize: 24576 },
    { id: 'small', loaded: false },
  ])
  assert.deepEqual(await inspectModels(cfg), [{ id: 'fallback' }])
  const native = 'http://127.0.0.1:1234/api/v1/models'
  assert.deepEqual(urls, [native, native, DEFAULT_URLS.lmstudio + '/models'])
})

test('OpenRouter uses account-specific catalog and structured generation at the official API only', async (t) => {
  const cfg = { ...assign(open(t).settings.memory, router), model: 'vendor/recorder' }
  const calls: { url: string; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    calls.push({ url: String(url), init })
    if (calls.length === 1)
      return Response.json({ data: [{ id: cfg.model, supported_parameters: ['structured_outputs'] }] })
    return Response.json({ choices: [{ message: { content: '{}' } }] })
  })
  assert.deepEqual(await inspectModels(cfg), [{ id: cfg.model, structured: true }])
  assert.equal(
    await generate(cfg, 'system', [{ role: 'user', content: 'input' }], () => {}, undefined, {
      type: 'object',
    }),
    '{}',
  )
  await assert.rejects(inspectModels({ ...cfg, baseUrl: 'https://example.org/v1' }), /공식/)
  assert.deepEqual(
    calls.map((c) => c.url),
    [DEFAULT_URLS.openrouter + '/models/user', DEFAULT_URLS.openrouter + '/chat/completions'],
  )
  for (const { init } of calls) {
    assert.equal(init.redirect, 'error')
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer ' + router.apiKey)
  }
  const raw = String(calls[1].init.body)
  assert.doesNotMatch(raw, /connectionId|test-secret/)
  const body = JSON.parse(raw)
  assert.equal(body.response_format.type, 'json_schema')
  assert.equal(body.provider.require_parameters, true)
})

test('browser approval uses S256, binds the one-use receipt to a connection, and never returns a key', async (t) => {
  const app = express()
  const oauth = registerOpenRouter(app)
  app.use(express.json())
  oauth.registerLocalRoutes()
  const server = createServer(app).listen(0, '127.0.0.1')
  t.after(() => server[Symbol.asyncDispose]())
  await once(server, 'listening')
  const address = server.address()
  assert.ok(address && typeof address !== 'string')
  const origin = 'http://127.0.0.1:' + address.port
  const localFetch = globalThis.fetch
  const post = async (path: string, body: object) => {
    const res = await localFetch(origin + '/api/openrouter/' + path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      redirect: 'error',
    })
    assert.equal(res.status, 200)
    return res.json()
  }
  const exchanges: { url: string; init: RequestInit }[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    exchanges.push({ url: String(url), init })
    return Response.json({ key: router.apiKey })
  })
  const { url, receipt } = await post('authorize', { connectionId: router.id })
  const authorization = new URL(url)
  assert.equal(authorization.origin, 'https://openrouter.ai')
  const query = authorization.searchParams
  assert.equal(query.get('code_challenge_method'), 'S256')
  assert.equal(query.get('callback_url'), origin + '/openrouter/callback')
  const state = query.get('state')
  assert.ok(state && !url.includes(receipt))
  const callback = (s: string) =>
    localFetch(origin + '/openrouter/callback?code=sample&state=' + encodeURIComponent(s), {
      redirect: 'manual',
    })
  assert.equal((await callback('invalid')).status, 400)
  assert.equal(exchanges.length, 0)
  const result = await callback(state)
  assert.equal(result.status, 303)
  assert.equal(result.headers.get('location'), '/openrouter/result')
  assert.equal((await callback(state)).status, 400)
  assert.equal(exchanges.length, 1)
  assert.equal(exchanges[0].url, DEFAULT_URLS.openrouter + '/auth/keys')
  assert.equal(exchanges[0].init.redirect, 'error')
  const exchange = JSON.parse(String(exchanges[0].init.body))
  assert.equal(exchange.code, 'sample')
  assert.equal(
    createHash('sha256').update(exchange.code_verifier).digest('base64url'),
    query.get('code_challenge'),
  )
  assert.deepEqual(await post('status', { receipt }), { status: 'ready' })
  const cfg = { ...router, apiKey: receipt }
  assert.throws(() => oauth.authorize(cfg, 'other'), /승인/)
  assert.throws(() => oauth.authorize({ ...cfg, baseUrl: 'https://example.org' }, router.id), /승인/)
  assert.equal(oauth.authorize(cfg, router.id).apiKey, router.apiKey)
  oauth.consume(receipt)
  assert.throws(() => oauth.authorize(cfg, router.id), /승인/)
  assert.deepEqual(await post('status', { receipt }), { status: 'expired' })
})
