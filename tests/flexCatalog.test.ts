import assert from 'node:assert/strict'
import { test } from 'node:test'
import { openaiFlex } from '../server/models/openaiFlex.ts'
import { createFlexCatalog } from '../server/models/flexCatalog.ts'
import { cacheModels, modelInfo } from '../shared/models/modelCatalog.ts'
import { flexTarget, roomTier, tierRates, type FlexInfo } from '../shared/models/serviceTier.ts'
import type { ModelConfig, ModelOption, Settings } from '../shared/types.ts'

const openai: ModelConfig = {
  provider: 'openai',
  model: 'gpt-test',
  connectionId: 'test',
  baseUrl: 'https://api.openai.com/v1',
  apiKey: 'fixture',
  maxTokens: 512,
  temperature: 1,
}
const router: ModelConfig = { ...openai, provider: 'openrouter', model: 'company/first', baseUrl: '' }
const controller = new AbortController()
const heading = '| Model | Input | Output | Cached input |\n| --- | --- | --- | --- |\n'
const prices = [
  'Prices per 1M tokens.',
  '### Standard pricing data',
  heading + '| gpt-test | $1 | $2 | $0.10 |',
  '#### Batch',
  heading + '| gpt-batch | $1 | $2 | $0.10 |',
  '#### Flex',
  '| Model | Short context input | Short context output | Short context cached input | Long context input | Long context output |',
  '| --- | --- | --- | --- | --- | --- |',
  '| gpt-vary (<272K context length) | $3 | $10 | - | $6 | $15 |',
  '',
  heading + '| gpt-test | $0.43 | $1 | $0.04 |',
  '### Another table',
  heading + '| gpt-other | $0 | $0 | $0 |',
].join('\n')

test('OpenAI parses only Flex text rates, marks cost tiers, and rejects ambiguous documents', () => {
  const result = openaiFlex(prices)
  assert.equal(result?.size, 2)
  assert.deepEqual(result?.get('gpt-test'), {
    rates: { input: 0.43, output: 1, cacheRead: 0.04 },
    standard: { input: 1, output: 2, cacheRead: 0.1 },
  })
  assert.deepEqual(result?.get('gpt-vary')?.rates, { input: 3, output: 10, variable: true })
  assert.equal(openaiFlex(prices.replace('#### Flex', '#### Unspecified')), undefined)
  assert.equal(openaiFlex(prices.replace('$0.43', 'tbd')), undefined)
  assert.equal(openaiFlex(prices.replace('1M', '1K')), undefined)
})

test('official-only OpenAI catalog supports newly listed IDs, survives offline, and never enables proxies', async (t) => {
  const service = createFlexCatalog()
  const list: ModelOption[] = [{ id: 'gpt-test' }, { id: 'gpt-batch' }]
  const mock = t.mock.method(globalThis, 'fetch', () => new Response(prices))
  const next = { ...openai, baseUrl: 'https://example.org/v1' }
  await service.refresh(next, list, [], controller.signal)
  assert.equal(mock.mock.callCount(), 0)
  await service.refresh(openai, list, [], controller.signal)
  assert.equal(mock.mock.callCount(), 1)
  assert.equal(String(mock.mock.calls[0].arguments[0]), 'https://developers.openai.com/api/docs/pricing.md')
  const info = list[0].info!
  const target = flexTarget(openai, info.flex)
  assert.ok(target)
  assert.equal(roomTier(openai, target, info.flex), 'flex')
  assert.equal(tierRates(openai, undefined, 'flex', Date.now(), info.flex)?.input, 0.43)
  assert.equal(flexTarget(next, info.flex), undefined)
  assert.equal(list[1].info?.flex?.supported, false)
  const state = {
    chat: openai,
    memory: openai,
    connections: [{ ...openai, id: 'test', name: 'Test' }],
  } as unknown as Settings
  state.modelCatalog = cacheModels(state, { test: { options: list } })
  mock.mock.mockImplementation(() => new Response('upstream error', { status: 503 }))
  const fresh: ModelOption[] = [{ id: 'gpt-test', info: { maxInput: 32768 } }]
  const retry = await service.refresh(openai, fresh, [], controller.signal)
  assert.ok(retry.partial)
  state.modelCatalog = cacheModels(state, { test: { options: fresh } })
  const saved = modelInfo(state, openai)
  assert.equal(saved.maxInput, 32768)
  assert.equal(saved.rates?.input, 1)
  assert.deepEqual(saved.flex, info.flex)
  assert.equal(modelInfo(state, next).flex, undefined)
})

test('OpenRouter combines positive index entries with exact per-model checks without leaking credentials', async (t) => {
  const service = createFlexCatalog()
  const list: ModelOption[] = [
    'company/first',
    'company/second',
    'company/new',
    'company/unknown',
    'company/bad?secret',
  ].map((id) => ({ id }))
  const details = (id: string, tier: string | null) => ({
    model_id: id,
    status: 0,
    service_tier: tier,
    pricing: { prompt: '0.0000012', completion: '0.000007', discount: 0.5 },
  })
  const calls: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const path = new URL(url).pathname
    assert.equal(new URL(url).origin, 'https://openrouter.ai')
    assert.deepEqual(Object.fromEntries(new Headers(init.headers)), { accept: 'application/json' })
    assert.equal(init.credentials, 'omit')
    assert.equal(init.redirect, 'error')
    calls.push(path)
    if (path.endsWith('/endpoints/zdr'))
      return Response.json({ data: [details('company/first', 'flex'), details('company/second', 'flex')] })
    const id = path.split('/').slice(-3, -1).join('/')
    return Response.json({ data: { id, endpoints: [details(id, id === 'company/first' ? null : 'flex')] } })
  })
  await service.refresh(
    router,
    list,
    ['company/first', 'company/first', 'company/bad?secret', 'missing/other'],
    controller.signal,
  )
  assert.deepEqual(calls.sort(), ['/api/v1/endpoints/zdr', '/api/v1/models/company/first/endpoints'])
  assert.equal(list[0].info?.flex?.supported, false)
  assert.equal(list[1].info?.flex?.rates?.input, 1.2)
  assert.equal(list[2].info?.flex, undefined)
  const selection: ModelOption[] = [{ id: 'company/new' }]
  await service.refresh(router, selection, ['company/new'], controller.signal, true)
  assert.equal(selection[0].info?.flex?.rates?.output, 7)
  await assert.rejects(
    service.refresh(router, [{ id: 'unknown/unlisted' }], ['unknown/unlisted'], controller.signal, true),
    /다시 조회/,
  )
  assert.equal(calls.length, 3)
})

test('date-based rates roll forward on stored models and explicit unsupported overrides the built-in list', () => {
  const route: ModelConfig = { ...openai, provider: 'google', baseUrl: '', model: 'gemini-4-carbon' }
  const info: FlexInfo = {
    provider: 'google',
    supported: true,
    checkedAt: '2026-01-01',
    rates: { input: 2 },
    standard: { input: 4 },
    validUntil: '2026-01-02',
    nextRates: { input: 3 },
    nextStandard: { input: 6 },
  }
  const now = Date.UTC(2026, 0, 3)
  assert.equal(tierRates(route, undefined, 'flex', now - 1, info)?.input, 2)
  assert.equal(tierRates(route, undefined, 'flex', now, info)?.input, 3)
  assert.equal(info.rates?.input, 2)
  assert.equal(flexTarget(route, { ...info, supported: false }), undefined)
  assert.equal(tierRates(route, { input: 8 }, 'flex', now, { ...info, nextRates: undefined }), undefined)
})
