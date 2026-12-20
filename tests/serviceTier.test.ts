import assert from 'node:assert/strict'
import https from 'node:https'
import { EventEmitter } from 'node:events'
import { Readable } from 'node:stream'
import { test, type TestContext } from 'node:test'
import type { ModelConfig } from '../shared/types.ts'
import { generate } from '../server/models/providers.ts'
import {
  flashRates,
  flexTarget,
  roomTier,
  tierRates,
  type ServiceTier,
} from '../shared/models/serviceTier.ts'
import { requestRates, googlePaidWritesFrom } from '../shared/models/promptCache.ts'
import { modelInfo } from '../shared/models/modelCatalog.ts'

const google: ModelConfig = {
  provider: 'google',
  model: 'gemini-4-carbon',
  baseUrl: '',
  connectionId: 'studio',
  apiKey: 'fixture',
  maxTokens: 512,
  temperature: 1,
}
const router: ModelConfig = { ...google, provider: 'openrouter', model: 'google/gemini-4-carbon' }
const read = (
  model: ModelConfig,
  received: (tier: ServiceTier) => void,
  signal?: AbortSignal,
  requested: 'standard' | 'flex' = 'flex',
) => generate(model, '', [], () => {}, signal, undefined, undefined, undefined, { requested, received })

test('room Flex preferences require a supported model and the matching route', () => {
  const target = flexTarget(google)!
  assert.equal(roomTier(google), 'standard')
  assert.equal(roomTier(google, target), 'flex')
  assert.equal(roomTier({ ...google, connectionId: 'new' }, target), 'standard')
  assert.equal(roomTier({ ...google, model: 'gemini-3.8-flash' }, target), 'standard')
  assert.ok(flexTarget({ ...google, model: 'models/gemini-3.8-flash' }))
  for (const route of [
    { ...google, provider: 'vertex' as const },
    { ...google, model: 'gemini-4-carbon-custom' },
    { ...router, model: 'google/gemini-4-carbon:free' },
  ]) {
    assert.equal(flexTarget(route), undefined)
    assert.equal(roomTier(route, target), 'standard')
  }
})

test('tier pricing snapshots include cache rates, preserve standard and leave unknown charges unset', () => {
  const base = modelInfo({}, google).rates!
  const standard = requestRates(google, base, undefined, googlePaidWritesFrom)!
  assert.deepEqual(tierRates(google, standard, 'flex'), {
    input: 2,
    output: 10,
    cacheRead: 0.1,
    cacheWrite: 2.5,
  })
  assert.equal(tierRates(google, standard, 'standard'), standard)
  assert.equal(standard.cacheWrite, 5)
  assert.equal(tierRates(google, { ...base, variable: true }, 'flex'), undefined)
  assert.equal(tierRates(google, standard, 'priority'), undefined)
  assert.equal(tierRates(router, { input: 3.99 }, 'flex')?.input, 2)
  const next = Date.UTC(2027, 0, 1)
  const flash = { ...google, model: 'gemini-3.8-flash' }
  assert.equal(modelInfo({}, flash).rates?.input, flashRates().input)
  assert.deepEqual(tierRates(flash, flashRates(next - 1), 'flex'), {
    input: 0.375,
    output: 1.875,
    cacheRead: 0.0375,
  })
  assert.deepEqual(tierRates(flash, flashRates(next), 'flex'), {
    input: 0.75,
    output: 3.75,
    cacheRead: 0.075,
  })
})

function mockFlex(
  t: TestContext,
  reply: (
    url: string,
    headers: Record<string, string>,
    body: Record<string, unknown>,
  ) => { status?: number; data: string; header?: string },
) {
  const fallback = t.mock.method(globalThis, 'fetch', () => {
    throw new Error('unexpected fallback')
  })
  const post = t.mock.method(
    https,
    'request',
    (url: string, options: { headers: Record<string, string> }, send: (response: Readable) => void) =>
      Object.assign(new EventEmitter(), {
        end(body: string) {
          const { status = 200, data, header } = reply(url, options.headers, JSON.parse(body))
          const rawHeaders = ['content-type', 'text/event-stream']
          if (header) rawHeaders.push('x-gemini-service-tier', header)
          send(Object.assign(Readable.from([Buffer.from(data)]), { statusCode: status, rawHeaders }))
        },
      }),
  )
  return { post, fallback }
}

test('Google Flex streams report the response header and prefer final usage metadata on disagreement', async (t) => {
  const reports: ServiceTier[] = []
  const metadata = ['SERVICE_TIER_STANDARD', undefined]
  const mock = mockFlex(t, (_url, headers, body) => {
    assert.equal(headers['x-server-timeout'], '1200')
    assert.equal(body.service_tier, 'flex')
    const packet = {
      candidates: [{ content: { parts: [{ text: 'reply' }] }, finishReason: 'STOP' }],
      usageMetadata: { serviceTier: metadata.shift() },
    }
    return { data: 'data: ' + JSON.stringify(packet) + '\n\n', header: 'flex' }
  })
  assert.equal(await read(google, (tier) => reports.push(tier)), 'reply')
  assert.deepEqual(reports, ['flex', 'standard'])
  assert.equal(await read(google, (tier) => reports.push(tier)), 'reply')
  assert.equal(reports.at(-1), 'flex')
  assert.equal(mock.post.mock.callCount(), 2)
})

test('OpenRouter uses service_tier on the request and records only a reported response tier', async (t) => {
  const reports: ServiceTier[] = []
  const data = 'data: {"choices":[{"delta":{"content":"reply"}}]}\n\n'
  const mock = mockFlex(t, (url, headers, body) => {
    assert.equal(headers['x-server-timeout'], undefined)
    assert.ok(url.endsWith('/chat/completions'))
    assert.equal(body.service_tier, 'flex')
    return { data: data + 'data: {"service_tier":"default","choices":[]}\n\ndata: [DONE]\n\n' }
  })
  assert.equal(await read(router, (tier) => reports.push(tier)), 'reply')
  assert.deepEqual(reports, ['standard'])
  t.mock.method(globalThis, 'fetch', (_url: string, options: RequestInit) => {
    assert.equal(JSON.parse(options.body as string).service_tier, 'default')
    return new Response(data + 'data: [DONE]\n\n')
  })
  assert.equal(await read(router, (tier) => reports.push(tier), undefined, 'standard'), 'reply')
  assert.deepEqual(reports, ['standard'])
  assert.equal(mock.post.mock.callCount(), 1)
})

test('a discovered OpenAI model sends the selected tier only to the official Chat Completions endpoint', async (t) => {
  const route: ModelConfig = { ...google, provider: 'openai', model: 'gpt-test' }
  const reports: ServiceTier[] = []
  const { post } = mockFlex(t, (url, _headers, body) => {
    assert.equal(url, 'https://api.openai.com/v1/chat/completions')
    assert.equal(body.service_tier, 'flex')
    assert.equal(body.model, route.model)
    return {
      data: 'data: {"service_tier":"flex","choices":[{"delta":{"content":"answer"}}]}\n\ndata: [DONE]\n\n',
    }
  })
  const call = (config: ModelConfig) =>
    generate(config, '', [], () => {}, undefined, undefined, undefined, undefined, {
      requested: 'flex',
      info: { provider: 'openai', supported: true, checkedAt: '2026-12-19' },
      received: (tier) => reports.push(tier),
    })
  assert.equal(await call(route), 'answer')
  assert.deepEqual(reports, ['flex'])
  await assert.rejects(call({ ...route, baseUrl: 'https://example.com/v1' }), /Flex를 지원하지/)
  assert.equal(post.mock.callCount(), 1)
})

test('Flex fails closed on unsupported models, cancellation and congestion without a paid retry', async (t) => {
  const { post, fallback } = mockFlex(t, () => ({ status: 503, data: 'sensitive upstream body' }))
  const ignore = () => {}
  await assert.rejects(read({ ...google, model: 'unknown' }, ignore), /Flex를 지원하지/)
  await assert.rejects(read(google, ignore, AbortSignal.abort()), { name: 'AbortError' })
  assert.equal(post.mock.callCount(), 0)
  await assert.rejects(read(google, ignore), /Flex.*503.*자동 재시도/)
  assert.equal(post.mock.callCount(), 1)
  assert.equal(fallback.mock.callCount(), 0)
})

test('Flex propagates cancellation while waiting for the upstream response', async (t) => {
  const controller = new AbortController()
  const pending = t.mock.method(https, 'request', (_url: string, { signal }: { signal: AbortSignal }) => {
    const req = Object.assign(new EventEmitter(), {
      end() {
        controller.abort()
      },
    })
    signal.addEventListener('abort', () => req.emit('error', signal.reason), { once: true })
    return req
  })
  await assert.rejects(
    read(google, () => {}, controller.signal),
    { name: 'AbortError' },
  )
  assert.equal(pending.mock.callCount(), 1)
})

test('OpenRouter Flex returns a single sanitized capacity error during a stream', async (t) => {
  const { post, fallback } = mockFlex(t, () => ({
    data: 'data: {"error":{"code":429,"message":"sensitive"}}\n\n',
  }))
  await assert.rejects(
    read(router, () => {}),
    (error: Error) => /Flex.*429/.test(error.message) && !error.message.includes('sensitive'),
  )
  assert.equal(post.mock.callCount(), 1)
  assert.equal(fallback.mock.callCount(), 0)
})
