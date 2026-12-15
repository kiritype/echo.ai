import test, { type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { GoogleAuth } from 'google-auth-library'
import { vertexTarget, vertexUrl } from '../vertexTarget.ts'
import { connectedSettings, consentScope, runsLocally } from '../modelRoutes.ts'
import { modelRef, selectModel, uniqueChoices, keyRequired } from '../modelChoices.ts'
import { Store } from '../server/store.ts'
import { inspectModels, generate, DEFAULT_URLS, type ModelConfig } from '../server/providers.ts'
import { settingsSchema } from '../server/schema.ts'
import { assertModelConsent } from '../server/connections.ts'
import { extractionSchema } from '../server/memory.ts'
import { keyMask } from '../shared.ts'

const vertex: ModelConfig = {
  provider: 'vertex',
  apiKey: '',
  baseUrl: vertexUrl('echo-example', 'global'),
  temperature: 0.3,
  maxTokens: 512,
  model: 'google/gemini-3.5-flash',
}
const turns = [{ role: 'user' as const, content: '테스트' }]
function intercept(t: TestContext, ...responses: Response[]) {
  const requests: Request[] = []
  t.mock.method(globalThis, 'fetch', async (url: URL | string, init: RequestInit) => {
    requests.push(new Request(url, init))
    return responses.shift()!
  })
  return requests
}
const stream = (packet: object) =>
  new Response('data: ' + JSON.stringify(packet) + '\n\n', {
    headers: { 'content-type': 'text/event-stream' },
  })
const openPacket = { choices: [{ delta: { content: '완료' }, finish_reason: 'stop' }] }
const geminiPacket = {
  candidates: [
    { content: { parts: [{ thought: true, text: '숨김' }, { text: '완료' }] }, finishReason: 'STOP' },
  ],
}

test('Vertex Gemini discovers publisher pages and refreshes server ADC before structured streaming', async (t) => {
  let calls = 0
  t.mock.method(GoogleAuth.prototype, 'getAccessToken', async () => 'token-' + ++calls)
  const requests = intercept(
    t,
    Response.json({
      publisherModels: [{ name: 'publishers/google/models/gemini-embedding-001' }],
      nextPageToken: 'next',
    }),
    Response.json({ publisherModels: [{ name: 'publishers/google/models/gemini-3.5-flash' }] }),
    stream(geminiPacket),
  )
  assert.deepEqual(await inspectModels(vertex), [{ id: 'gemini-3.5-flash' }])
  assert.equal(requests[0].headers.get('authorization'), 'Bearer token-1')
  assert.equal(requests[0].headers.get('x-goog-user-project'), 'echo-example')
  assert.equal(new URL(requests[1].url).searchParams.get('pageToken'), 'next')
  assert.equal(await generate(vertex, '기억', turns, () => {}, undefined, extractionSchema), '완료')
  const req = requests[2]
  assert.equal(
    req.url,
    'https://aiplatform.googleapis.com/v1/projects/echo-example/locations/global/publishers/google/models/gemini-3.5-flash:streamGenerateContent?alt=sse',
  )
  assert.equal(req.headers.get('authorization'), 'Bearer token-2')
  assert.equal(req.redirect, 'error')
  const body = await req.json()
  assert.deepEqual(body.contents, [{ role: 'user', parts: [{ text: '테스트' }] }])
  assert.deepEqual(body.generationConfig.responseJsonSchema, extractionSchema)
  assert.equal(body.generationConfig.responseMimeType, 'application/json')
})

test('Vertex rejects edited hosts, malformed locations, unsafe IDs and auth error text', async (t) => {
  t.mock.method(GoogleAuth.prototype, 'getAccessToken', async () => {
    throw Error('내부 인증 오류 secret')
  })
  const requests = intercept(t, stream(geminiPacket))
  for (const host of [
    'https://example.com',
    'https://aiplatform.googleapis.com.example.com',
    'http://localhost:1234',
  ]) {
    const bad = { ...vertex, baseUrl: vertex.baseUrl.replace('https://aiplatform.googleapis.com', host) }
    await assert.rejects(inspectModels(bad), /프로젝트 ID/)
    await assert.rejects(
      generate(bad, '', turns, () => {}),
      /프로젝트 ID/,
    )
  }
  assert.equal(vertexUrl('echo-example', 'asia/../../'), '')
  assert.equal(vertexTarget(vertex.baseUrl + '?debug'), null)
  await assert.rejects(
    generate({ ...vertex, model: '../wrong' }, '', turns, () => {}),
    /모델 ID/,
  )
  await assert.rejects(
    inspectModels(vertex),
    (e: Error) => e.message.includes('기본 인증') && !e.message.includes('secret'),
  )
  assert.equal(requests.length, 0)
  const regional = {
    ...vertex,
    baseUrl: vertexUrl('echo-example', 'asia-northeast3'),
    apiKey: 'temporary-access',
  }
  await generate(regional, '', turns, () => {})
  assert.equal(new URL(requests[0].url).host, 'asia-northeast3-aiplatform.googleapis.com')
  assert.equal(requests[0].headers.get('authorization'), 'Bearer temporary-access')
})

test('Strata lists the active model, permits a keyless loopback and sends schema for memory', async (t) => {
  const config: ModelConfig = { ...vertex, provider: 'strata', model: 'active', baseUrl: '' }
  const requests = intercept(
    t,
    Response.json({ data: [{ id: 'active', context_length: 32768 }] }),
    stream(openPacket),
  )
  assert.deepEqual(await inspectModels(config), [{ id: 'active', loaded: true, contextSize: 32768 }])
  assert.equal(requests[0].url, 'http://127.0.0.1:8080/v1/models')
  assert.equal(requests[0].headers.has('authorization'), false)
  assert.ok(runsLocally(config))
  assert.equal(
    await generate({ ...config, apiKey: 'test' }, '기억', turns, () => {}, undefined, extractionSchema),
    '완료',
  )
  assert.equal(requests[1].headers.get('authorization'), 'Bearer test')
  assert.equal(requests[1].url, DEFAULT_URLS.strata + '/chat/completions')
  assert.deepEqual((await requests[1].json()).response_format.json_schema.schema, extractionSchema)
})

test('OpenRouter filters non-text endpoints and reports known prices without guessing', async (t) => {
  const config: ModelConfig = {
    ...vertex,
    baseUrl: DEFAULT_URLS.openrouter,
    provider: 'openrouter',
    apiKey: 'test',
  }
  const requests = intercept(
    t,
    Response.json({
      data: [
        { id: 'a', name: 'Example', pricing: { completion: '0.001' } },
        { id: 'b:free', pricing: { prompt: '0', completion: '0.0' } },
        { id: 'c:free', pricing: { prompt: '0' } },
        { id: 'image', architecture: { output_modalities: ['image'] } },
      ],
    }),
    stream(openPacket),
  )
  assert.deepEqual(await inspectModels(config), [
    { id: 'a', name: 'Example', price: 'paid' },
    { id: 'b:free', price: 'free' },
    { id: 'c:free' },
  ])
  assert.equal(requests[0].url, DEFAULT_URLS.openrouter + '/models/user')
  await generate(config, '', turns, () => {}, undefined, extractionSchema)
  assert.deepEqual((await requests[1].json()).provider, { require_parameters: true })
})

test('same ID through two services stays distinct in favorites and recents, with no secrets after reopening', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const base = connectedSettings(db.settings)
  const one = { connectionId: 'or', model: 'gemini-3.5-flash' },
    two = { ...one, connectionId: 'vx' }
  base.connections.push(
    { id: 'or', name: 'OR', provider: 'openrouter', apiKey: 'session-key', baseUrl: DEFAULT_URLS.openrouter },
    { id: 'vx', name: 'VX', provider: 'vertex', apiKey: '', baseUrl: vertex.baseUrl },
  )
  base.modelFavorites = uniqueChoices(base.connections, [one, two, one])
  const first = selectModel(base, 'chat', one)
  first.externalConsent = consentScope(first)
  db.saveSettings(settingsSchema.parse(first))
  assert.equal(db.library().settings.chat.apiKey, keyMask)
  const next = selectModel(connectedSettings(db.library().settings), 'chat', two)
  const mixed = selectModel(next, 'memory', one)
  assert.ok(mixed.separate)
  assert.throws(() => assertModelConsent(mixed, 'memory'), /동의/)
  mixed.externalConsent = consentScope(mixed)
  db.saveSettings(settingsSchema.parse(mixed))
  assert.equal(db.settings.memory.apiKey, 'session-key')
  assert.equal(db.settings.chat.apiKey, '')
  assert.deepEqual(modelRef(db.settings.chat), [two])
  const persisted = new Store(db.db).settings
  assert.deepEqual(persisted.recentModels, [two, one])
  assert.deepEqual(persisted.modelFavorites, [one, two])
  assert.ok(!JSON.stringify(persisted).includes('session-key'))
  assert.equal(keyRequired(persisted.connections!.find((c) => c.id === 'or')!), true)
  assert.equal(!!keyRequired(persisted.connections!.find((c) => c.id === 'vx')!), false)
  assert.throws(() => assertModelConsent(persisted, 'memory'), /API 키/)
})

test('Vertex cancels a pending ADC lookup and never sends an abandoned request', async (t) => {
  const requests = intercept(t)
  const controller = new AbortController()
  t.mock.method(GoogleAuth.prototype, 'getAccessToken', () => new Promise(() => {}))
  const pending = inspectModels(vertex, controller.signal)
  controller.abort()
  await assert.rejects(pending, { name: 'AbortError' })
  assert.equal(requests.length, 0)
})

test('Vertex rejects a repeated page and hides error payloads without falling back to another provider', async (t) => {
  const page = { publisherModels: [], nextPageToken: 'unchanged' }
  const requests = intercept(
    t,
    Response.json(page),
    Response.json(page),
    new Response('private data', { status: 403 }),
  )
  const cfg = { ...vertex, apiKey: 'temporary' }
  await assert.rejects(inspectModels(cfg), /목록을 끝까지/)
  await assert.rejects(
    generate(cfg, '', turns, () => {}),
    (error: Error) => error.message.includes('403') && !error.message.includes('private data'),
  )
  assert.equal(requests.length, 3)
  assert.ok(requests.every((r) => new URL(r.url).host === 'aiplatform.googleapis.com'))
})

test('switching a linked role follows chat until memory is assigned, and deleted links leave no shortcuts', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const initial = connectedSettings(db.settings)
  const strata = {
    id: 'second',
    provider: 'strata' as const,
    baseUrl: DEFAULT_URLS.strata,
    apiKey: '',
    name: 'Strata',
  }
  initial.connections.push(strata)
  const second = { connectionId: strata.id, model: 'chat' }
  const first = { connectionId: initial.chat.connectionId!, model: 'chat' }
  const linked = selectModel(initial, 'chat', second)
  assert.equal(linked.separate, false)
  db.saveSettings({ ...linked, modelFavorites: [first, second] })
  const next = selectModel(connectedSettings(db.library().settings), 'chat', first)
  db.saveSettings({ ...next, connections: next.connections.filter((c) => c.id !== strata.id) })
  assert.deepEqual(db.settings.modelFavorites, [first])
  assert.deepEqual(db.settings.recentModels, [first])
  assert.throws(() => selectModel(connectedSettings(db.settings), 'memory', second), /삭제된/)
})
