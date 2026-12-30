import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, type TestContext } from 'node:test'
import bundled from '../model-catalog.json' with { type: 'json' }
import { createModelReference } from '../server/models/modelReference.ts'
import { referenceSchema } from '../server/models/referenceSchema.ts'
import { settingsSchema } from '../server/storage/schema.ts'
import { verifiedFlexQuote } from '../shared/models/flexAccess.ts'
import { cacheModels, modelInfo, publicModels } from '../shared/models/modelCatalog.ts'
import { tierRates } from '../shared/models/serviceTier.ts'
import { defaultPrompts, type ModelOption, type Settings } from '../shared/types.ts'
import { verifiedFlex } from './flexFixture.ts'

const id = 'org/example'
const rates = { input: 2, output: 8, request: 0.01 }
const flexRates = { input: 1, output: 4 }
const openrouter = {
  source: 'https://openrouter.ai/api/v1/models',
  unit: 'USD per million text tokens; request in USD',
  asOf: '2026-12-15',
  models: {
    [id]: { rates, flexRates, contextWindow: 8192, maxOutput: 4096 },
    '~org/example-latest:free': { rates: { input: 0, output: 0 } },
    'org/automatic': { contextWindow: 1024 },
  },
}

const connection = { id: 'router', name: 'Router', provider: 'openrouter' as const, baseUrl: '', apiKey: '' }
const route = { ...connection, model: id, connectionId: connection.id, temperature: 1, maxTokens: 1024 }
const initial: Settings = {
  ...defaultPrompts,
  userName: 'Reader',
  persona: '',
  connections: [connection],
  chat: route,
  memory: route,
  separate: false,
  contextSize: 4096,
  memorySize: 4096,
  interval: 1,
}

async function setup(t: TestContext) {
  const dir = await mkdtemp(join(tmpdir(), 'echo-router-catalog-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const doc = { ...bundled, revision: bundled.revision + 1, openrouter: structuredClone(openrouter) }
  t.mock.method(globalThis, 'fetch', async () => Response.json(doc))
  const service = createModelReference(dir)
  const signal = new AbortController().signal
  return { doc, service, signal }
}

test('v3 accepts optional OpenRouter prices and exact variants without relaxing Flex grants', () => {
  const accepts = (value?: unknown) => referenceSchema.safeParse({ ...bundled, openrouter: value }).success
  assert.ok(accepts())
  assert.ok(accepts(openrouter))
  for (const patch of [
    { source: 'https://example.org/models' },
    { unit: 'per token' },
    { asOf: '9999-12-31' },
    { models: {} },
    { models: { 'org/../example': { rates } } },
    { models: { [id]: {} } },
    { models: { [id]: { rates, url: 'https://example.org' } } },
    { models: { [id]: { rates, flexValidUntil: '2030-01-01' } } },
    { models: { [id]: { rates, contextWindow: 0 } } },
  ])
    assert.ok(!accepts({ ...openrouter, ...patch }))
  const flex = [{ provider: 'openrouter', model: '~org/example-latest:free', verifiedAt: openrouter.asOf }]
  assert.ok(!referenceSchema.safeParse({ ...bundled, openrouter, flex }).success)
})

test('refresh fills missing OpenRouter prices and limits only on listed IDs and verifies them on save', async (t) => {
  const { service, signal } = await setup(t)
  const options: ModelOption[] = [{ id }, { id: id + ':free' }]
  assert.equal(
    await service.refresh({ ...route, baseUrl: 'https://example.org' }, options, signal),
    undefined,
  )
  const status = await service.refresh(route, options, signal)
  assert.equal(status?.source, 'remote')
  assert.deepEqual(
    options.map((option) => option.id),
    [id, id + ':free'],
  )
  const info = modelInfo(initial, route, options[0])
  assert.deepEqual(info.rates, rates)
  assert.equal(info.checkedAt, openrouter.asOf)
  assert.equal(info.contextWindow, 8192)
  assert.equal(info.maxOutput, 4096)
  assert.equal(modelInfo(initial, { ...route, model: id + ':free' }, options[1]).rates, undefined)
  const modelCatalog = cacheModels(initial, { router: { options } })
  const saved = settingsSchema.parse({ ...initial, modelCatalog })
  saved.modelCatalog![0].info.reference!.rates = { input: 0, output: 0 }
  service.validate(saved, initial)
  assert.deepEqual(modelInfo(saved, route).rates, rates)
  assert.equal(modelInfo(saved, route).checkedAt, openrouter.asOf)
})

test('OpenRouter keeps live limits, standard and Flex prices and a provider veto ahead of catalog estimates', async (t) => {
  const { service, signal } = await setup(t)
  const settings = { ...initial, ...verifiedFlex(route) }
  const live = { rates: { input: 0, output: 0 }, maxOutput: 512 }
  const option: ModelOption = { id, info: live, contextSize: 2048 }
  await service.refresh(route, [option], signal)
  const info = modelInfo(settings, route, option)
  assert.equal(info.maxOutput, 512)
  assert.equal(info.contextWindow, 2048)
  assert.deepEqual(info.rates, live.rates)
  assert.notEqual(info.checkedAt, openrouter.asOf)
  assert.equal(verifiedFlexQuote(initial, route, info), undefined)
  assert.deepEqual(verifiedFlexQuote(settings, route, info)?.rates, flexRates)
  const flex = {
    provider: route.provider,
    checkedAt: '2026-12-14',
    supported: true,
    rates: { variable: true },
  }
  option.info = { ...option.info, flex }
  assert.deepEqual(verifiedFlexQuote(settings, route, modelInfo(settings, route, option))?.rates, flex.rates)
  option.info.flex = { ...flex, supported: false }
  assert.equal(verifiedFlexQuote(settings, route, modelInfo(settings, route, option)), undefined)
})

test('the offline picker distinguishes priced OpenRouter IDs, unpriced routers and rolling aliases', () => {
  const carbon = { ...route, model: 'google/gemini-4-carbon' }
  const alias = { ...route, model: '~google/gemini-carbon-latest' }
  const settings = { ...initial, ...verifiedFlex(carbon) }
  const ids = publicModels(connection)
  assert.ok(ids.includes(carbon.model) && ids.includes(alias.model) && ids.includes('openrouter/auto'))
  assert.equal(modelInfo(settings, { ...route, model: 'openrouter/auto' }).rates, undefined)
  assert.equal(verifiedFlexQuote(settings, alias, modelInfo(settings, alias)), undefined)
  const info = modelInfo(settings, carbon)
  const quote = verifiedFlexQuote(settings, carbon, info)
  assert.equal(quote?.checkedAt, '2026-12-15')
  assert.deepEqual(quote?.rates, { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 0.1, reasoning: 10 })
  assert.equal(info.rates?.input, 4)
  assert.equal(info.maxOutput, 943718)
})

test('OpenRouter Flex fallback expires independently at UTC midnight and stays on the official route', () => {
  const flash = { ...route, model: 'google/gemini-3.8-flash' }
  const midnight = Date.UTC(2027, 0, 1)
  const info = modelInfo({ ...verifiedFlex(flash) }, flash)
  assert.deepEqual(tierRates(flash, info.rates, 'flex', midnight - 1), {
    input: 0.375,
    output: 1.875,
    cacheRead: 0.0375,
    cacheWrite: 0.0375,
    reasoning: 1.875,
  })
  assert.equal(tierRates(flash, info.rates, 'flex', midnight), undefined)
  assert.equal(tierRates(flash, info.rates, 'standard', midnight, info.flex)?.input, 0.825)
  const custom = { ...flash, baseUrl: 'https://example.org' }
  assert.equal(tierRates(custom, info.rates, 'flex', midnight - 1), undefined)
})

test('removing a listed model from a newer price sheet suppresses both cached and bundled estimates', async (t) => {
  const { doc, service, signal } = await setup(t)
  const carbon = { ...route, model: 'google/gemini-4-carbon' }
  const settings = { ...initial, ...verifiedFlex(carbon) }
  Object.assign(doc, { flex: settings.featureCatalog.flex })
  Object.assign(doc.openrouter.models, { [carbon.model]: { rates, flexRates } })
  const options: ModelOption[] = [{ id: carbon.model }]
  await service.refresh(carbon, options, signal)
  const prior = { ...settings, modelCatalog: cacheModels(settings, { router: { options } }) }
  service.validate(prior, initial)
  assert.deepEqual(modelInfo(prior, carbon).rates, rates)
  assert.deepEqual(verifiedFlexQuote(prior, carbon, modelInfo(prior, carbon))?.rates, flexRates)
  doc.revision++
  Reflect.deleteProperty(doc.openrouter.models, carbon.model)
  const listed = [{ id: carbon.model }]
  const status = await service.refresh(carbon, listed, signal)
  const next = {
    ...prior,
    featureCatalog: status?.features,
    modelCatalog: cacheModels(prior, { router: { options: listed } }),
  }
  service.validate(next, prior)
  const info = modelInfo(next, carbon)
  assert.equal(info.rates, undefined)
  assert.equal(info.maxOutput, undefined)
  assert.equal(tierRates(carbon, info.rates, 'flex', Date.now(), info.flex), undefined)
})

test('a partial provider price and a confirmed but unpriced Flex endpoint stay incomplete', async (t) => {
  const { service, signal } = await setup(t)
  const settings = { ...initial, ...verifiedFlex(route) }
  const flex = { provider: route.provider, supported: true, checkedAt: '2026-12-19' }
  const option: ModelOption = { id, info: { rates: { input: 1 }, flex } }
  await service.refresh(route, [option], signal)
  const info = modelInfo(settings, route, option)
  assert.deepEqual(info.rates, { input: 1 })
  const quote = verifiedFlexQuote(settings, route, info)
  assert.ok(quote)
  assert.equal(quote.rates, undefined)
  assert.equal(quote.checkedAt, flex.checkedAt)
})
