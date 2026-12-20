import assert from 'node:assert/strict'
import test from 'node:test'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { generate } from '../server/models/providers.ts'
import { SearchChat } from '../server/models/searchChat.ts'
import { supportsSearchChat, sourceUrl } from '../shared/models/searchChat.ts'
import type { ModelConfig } from '../shared/types.ts'

const config: ModelConfig = {
  provider: 'google',
  model: 'gemini-4-carbon',
  baseUrl: '',
  apiKey: 'test',
  temperature: 0.8,
  maxTokens: 2048,
}
test('web search is only attached to explicit, supported direct studio generations', async (t) => {
  const attempted = t.mock.method(globalThis, 'fetch', () => {
    throw Error('no network')
  })
  assert.ok(supportsSearchChat({ ...config, model: 'models/gemini-3.8-flash' }))
  assert.ok(supportsSearchChat({ ...config, model: 'gemini-2.5-flash-lite' }))
  const call = (model: ModelConfig, schema?: object) =>
    generate(model, '', [], () => {}, undefined, schema, undefined, undefined, undefined, new SearchChat())
  for (const model of [
    { ...config, provider: 'openrouter' as const, model: 'google/gemini-4-carbon' },
    { ...config, provider: 'vertex' as const },
    { ...config, model: 'gemini-4-carbon-other' },
    { ...config, baseUrl: 'https://example.org' },
  ]) {
    assert.equal(supportsSearchChat(model), false)
    await assert.rejects(call(model), /서치챗/)
  }
  await assert.rejects(call(config, {}), /서치챗/)
  assert.equal(attempted.mock.callCount(), 0)
})

test('grounding sources are bounded HTTPS links and query evidence is never treated as a definitive bill', () => {
  const meta = new SearchChat()
  assert.equal(meta.attribution(), undefined)
  assert.equal(meta.usage(config.model).queries, 0)
  const rejected = [
    'http://example.org/',
    'https://name:pwd@example.org',
    'javascript:alert(1)',
    'data:text/html,abc',
    '//example.org',
    'https://example.org/\nq',
    'https://example.org/' + 'x'.repeat(8192),
  ]
  for (const uri of rejected) assert.equal(sourceUrl(uri), undefined)
  const web = { uri: 'https://example.org/one', title: 'one' }
  meta.observe({ groundingChunks: [...rejected.map((uri) => ({ web: { uri } })), { web }, { web }] })
  assert.deepEqual(meta.attribution()?.sources, [web])
  assert.equal(meta.usage(config.model).queries, undefined)
  const second = { web: { uri: 'https://example.org/two' } }
  meta.observe({
    groundingChunks: [second],
    webSearchQueries: ['', ' Q ', 'Q', null, 'Z'],
    searchEntryPoint: { renderedContent: '<div>Google</div>' },
  })
  meta.observe({
    groundingChunks: [{ web }, second],
    webSearchQueries: ['Z'],
    searchEntryPoint: { renderedContent: 'x'.repeat(65537) },
  })
  assert.equal(meta.attribution()?.sources.length, 2)
  assert.equal(meta.attribution()?.suggestions, '<div>Google</div>')
  assert.deepEqual(meta.usage(config.model), { billing: 'query', queries: 2, unitUsd: 0.014 })
  assert.deepEqual(meta.usage('gemini-2.5-flash-lite'), { billing: 'request', queries: 2, unitUsd: 0.035 })
  assert.doesNotMatch(JSON.stringify(meta.usage(config.model)), /Google|example|Q|Z/)
})

test('search, reasoning, cache and Flex coexist on the wire, with no fallback when rejected', async (t) => {
  const model = { ...config, connectionId: 'studio', reasoningEffort: 'high' as const }
  const fallback = t.mock.method(globalThis, 'fetch', () => {
    throw Error('no standard retries')
  })
  const bodies: Record<string, unknown>[] = []
  const response = {
    candidates: [
      { content: { parts: [{ text: 'answer' }] }, groundingMetadata: { webSearchQueries: ['q'] } },
    ],
    usageMetadata: { serviceTier: 'flex', promptTokenCount: 12, candidatesTokenCount: 2 },
  }
  const post = t.mock.method(
    https,
    'request',
    (_url: string, _options: unknown, reply: (stream: Readable) => void) =>
      Object.assign(new EventEmitter(), {
        end(body: string) {
          bodies.push(JSON.parse(body))
          const payload =
            bodies.length === 1 ? response : { error: { message: 'confidential upstream details' } }
          reply(
            Object.assign(Readable.from([Buffer.from(JSON.stringify(payload))]), {
              statusCode: bodies.length === 1 ? 200 : 400,
              rawHeaders: ['Content-Type', 'application/json'],
            }),
          )
        },
      }),
  )
  const run = (collector: SearchChat) =>
    generate(
      model,
      '',
      [],
      () => {},
      undefined,
      undefined,
      undefined,
      { preference: { provider: 'google', connectionId: 'studio', model: model.model, mode: 'no-write' } },
      { requested: 'flex', received: () => {} },
      collector,
    )
  const search = new SearchChat()
  assert.equal(await run(search), 'answer')
  assert.equal(search.usage(model.model).queries, 1)
  assert.equal(bodies[0].service_tier, 'flex')
  assert.deepEqual(bodies[0].tools, [{ google_search: {} }])
  assert.deepEqual(bodies[0].cacheControl, { mode: 'OFF' })
  assert.deepEqual((bodies[0].generationConfig as { thinkingConfig: unknown }).thinkingConfig, {
    thinkingLevel: 'HIGH',
  })
  await assert.rejects(
    run(new SearchChat()),
    (error: Error) => /400/.test(error.message) && !error.message.includes('confidential'),
  )
  assert.equal(post.mock.callCount(), 2)
  assert.equal(fallback.mock.callCount(), 0)
})
