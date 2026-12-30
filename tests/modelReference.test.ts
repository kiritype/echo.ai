import assert from 'node:assert/strict'
import { test } from 'node:test'
import source from '../model-catalog.json' with { type: 'json' }
import { referenceSchema } from '../server/models/referenceSchema.ts'
import { settingsSchema } from '../server/storage/schema.ts'
import { roomFlex, verifiedFlexQuote } from '../shared/models/flexAccess.ts'
import { modelInfo } from '../shared/models/modelCatalog.ts'
import {
  currentPrices,
  featureCatalog,
  referenceEntry,
  referenceProvider,
} from '../shared/models/reference.ts'
import { modelEffortLevels } from '../shared/models/reasoning.ts'
import { flexQuote, flexTarget, type FlexInfo } from '../shared/models/serviceTier.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'

const doc = referenceSchema.parse(source)
const rates = { input: 2, output: 8 }
const flexRates = { input: 1, output: 4 }
const version = { asOf: '2030-01-01', revision: doc.revision + 1 }

test('every bundled Flex model is selectable without prior receipts and keeps unlisted prices unknown', () => {
  const settings = { labs: { flex: true } }
  for (const { provider, model } of featureCatalog(doc).flex) {
    const saved = { provider, model, connectionId: 'official' }
    const route = { ...saved, baseUrl: '' }
    const info = modelInfo({}, route)
    const access = roomFlex(settings, route, saved, info.flex)
    assert.equal(access.selected, true, model)
    assert.deepEqual(flexTarget(route, access.info), saved)
    assert.equal(roomFlex({}, route, saved, info.flex).unavailable, true, model)
    const row = provider === 'openrouter' ? doc.openrouter?.models[model] : doc[provider][model]
    if (!row?.flexRates) assert.equal(verifiedFlexQuote(settings, route, info)?.rates, undefined, model)
  }
})

test('official trials and verified grants preserve distinct dates across refresh and saved settings', () => {
  const model = 'gemini-4-sample'
  const flex = [
    { provider: 'google', model, officialAt: '2026-01-02' },
    { provider: 'openai', model: 'gpt-example', verifiedAt: doc.asOf },
    { provider: 'openrouter', model: 'google/' + model, officialAt: doc.asOf },
  ]
  const cacheOptimization = [
    { model, officialAt: '2026-01-02' },
    { model: 'gemini-4-tested', verifiedAt: doc.asOf },
  ]
  const vertex = Object.fromEntries(
    cacheOptimization.map(({ model, ...dates }) => [
      model,
      { cacheOptimization: { mode: 'interactions', ...dates } },
    ]),
  )
  const value = featureCatalog(referenceSchema.parse({ ...doc, flex, vertex }))
  const expected = { revision: doc.revision, asOf: doc.asOf, flex, cacheOptimization }
  assert.deepEqual(value, expected)
  const saved = settingsSchema.shape.featureCatalog
  assert.deepEqual(saved.parse(value), expected)
  for (const dates of [{}, { officialAt: '9999-01-01' }, { officialAt: doc.asOf, verifiedAt: doc.asOf }]) {
    assert.equal(saved.safeParse({ ...value, cacheOptimization: [{ model, ...dates }] }).success, false)
    assert.equal(
      saved.safeParse({ ...value, flex: [{ provider: 'google', model, ...dates }] }).success,
      false,
    )
  }
})

test('catalog accepts exact dated Flex grants without deriving access from prices', () => {
  const flex = [
    { provider: 'google', model: 'gemini-example', verifiedAt: doc.asOf },
    { provider: 'openai', model: 'gpt-example', verifiedAt: '2026-01-01' },
    { provider: 'openrouter', model: 'google/gemini-example', verifiedAt: doc.asOf },
  ]
  assert.deepEqual(referenceSchema.parse({ ...doc, flex }).flex, flex)
  assert.deepEqual(referenceSchema.parse({ ...doc, flex: [] }).flex, [])
  assert.equal(referenceSchema.parse({ ...doc, flex: undefined }).flex, undefined)
  const [google, openai, router] = flex
  for (const invalid of [
    true,
    false,
    [google, { ...google, verifiedAt: '2026-01-01' }],
    [{ ...google, model: 'models/gemini-example' }],
    [{ ...google, model: 'gemini-*' }],
    [{ ...google, provider: 'vertex' }],
    [{ ...openai, model: 'org/gpt-example' }],
    [{ ...router, model: 'gemini-example' }],
    [{ ...router, model: 'google/gemini-example:online' }],
    [{ ...router, model: 'google/../gemini-example' }],
    [{ ...openai, verifiedAt: '9999-12-31' }],
    [{ ...google, officialAt: doc.asOf }],
    [{ provider: 'openrouter', model: router.model, officialAt: '9999-01-01' }],
    [{ provider: 'google', model: Object.keys(doc.googleAliases)[0], officialAt: doc.asOf }],
    [{ ...google, verifiedAt: undefined }],
    [{ ...router, endpoint: 'https://example.org/' }],
  ])
    assert.equal(referenceSchema.safeParse({ ...doc, flex: invalid }).success, false)
})

test('cache optimization is an explicit dated global Vertex grant, never a price or regional default', () => {
  const id = 'gemini-4-carbon'
  const grant = { mode: 'interactions', verifiedAt: doc.asOf }
  const row = { cacheOptimization: grant }
  const incompatible = { cacheOptimization: { mode: 'interactions', officialAt: doc.asOf } }
  assert.equal(
    referenceSchema.safeParse({ ...doc, vertex: { 'gemini-3-example': incompatible } }).success,
    false,
  )
  const unlisted = referenceSchema.parse({ ...doc, vertex: { [id]: { rates } } })
  assert.equal(referenceEntry(unlisted, 'vertex', id)?.cacheOptimization, undefined)
  const verified = referenceSchema.parse({ ...doc, vertex: { [id]: row } })
  assert.deepEqual(referenceEntry(verified, 'vertex', id)?.cacheOptimization, grant)
  assert.equal(referenceEntry(verified, 'vertexRegional', id)?.cacheOptimization, undefined)
  for (const provider of ['google', 'openai', 'anthropic', 'vertexRegional'])
    assert.equal(
      referenceSchema.safeParse({ ...doc, [provider]: { ...doc.google, [id]: row } }).success,
      false,
    )
  for (const cacheOptimization of [
    true,
    { mode: 'interactions' },
    { ...grant, mode: 'other' },
    { ...grant, verifiedAt: '9999-01-01' },
    { ...grant, officialAt: doc.asOf },
    { mode: 'interactions', officialAt: '9999-01-01' },
    { ...grant, url: 'https://example.org/' },
  ])
    assert.equal(
      referenceSchema.safeParse({ ...doc, vertex: { [id]: { cacheOptimization } } }).success,
      false,
    )
})

test('a bad row invalidates the entire reference before publication or application', () => {
  for (const entry of [
    { levels: ['max'] },
    { levels: ['low', 'low'] },
    { levels: ['high', 'medium'] },
    { rates: { input: 0 } },
    { rates: { input: -1, output: 0 } },
    { rates, flexRates, nextRates: rates, validUntil: '2030-01-01' },
    { rates, nextRates: rates },
    { rates, baseUrl: 'https://example.org/v1' },
    { searchChat: true },
    { searchChat: { billing: 'token', unitUsd: 0.01 } },
    { searchChat: { billing: 'request', unitUsd: -0.01 } },
    { searchChat: { billing: 'query', unitUsd: 0, tools: [] } },
  ]) {
    assert.equal(
      referenceSchema.safeParse({ ...doc, google: { ...doc.google, invalid: entry } }).success,
      false,
    )
  }
  assert.equal(referenceSchema.safeParse({ ...doc, googleAliases: { a: 'b', b: 'a' } }).success, false)
  for (const provider of ['openai', 'anthropic']) {
    assert.equal(
      referenceSchema.safeParse({
        ...doc,
        [provider]: { invalid: { searchChat: { billing: 'query', unitUsd: 0 } } },
      }).success,
      false,
    )
  }
})

test('reference aliases are local to their provider and do not merge regional prices', () => {
  const catalog = referenceSchema.parse({
    ...doc,
    googleAliases: { alias: 'example' },
    google: { example: { levels: ['medium'], rates } },
    vertex: { alias: { levels: ['low'], rates } },
    vertexRegional: { alias: { rates: flexRates } },
    openai: { alias: { levels: ['high'] } },
  })
  assert.deepEqual(referenceEntry(catalog, 'google', 'models/alias'), catalog.google.example)
  assert.deepEqual(referenceEntry(catalog, 'vertexRegional', 'google/alias'), {
    levels: ['low'],
    rates: flexRates,
  })
  assert.deepEqual(referenceEntry(catalog, 'openai', 'alias-2026-12-01')?.levels, ['high'])
  assert.equal(referenceEntry(catalog, 'anthropic', 'alias'), undefined)
  assert.equal(
    referenceProvider({ provider: 'vertex', baseUrl: vertexUrl('example-project', 'us-east1') }),
    'vertexRegional',
  )
  assert.equal(referenceProvider({ provider: 'anthropic', baseUrl: 'https://example.org/v1' }), undefined)
})

test('reference prices supersede stale quotes while preserving explicit Flex denial and newer quotes', () => {
  const route = { provider: 'google' as const, model: 'gemini-helium', baseUrl: '' }
  const reference = { ...version, rates, flexRates, levels: [] }
  const read = (flex: FlexInfo) => modelInfo({}, route, { id: route.model, info: { reference, flex } })
  const old = {
    provider: 'google' as const,
    checkedAt: '2029-12-31',
    standard: flexRates,
    rates,
    supported: true,
  }
  assert.deepEqual(read(old).rates, rates)
  assert.deepEqual(flexQuote(route, read(old))?.rates, flexRates)
  assert.deepEqual(modelEffortLevels(route, read(old)), [])
  assert.equal(flexQuote(route, read({ ...old, supported: false })), undefined)
  const latest = read({ ...old, checkedAt: '2030-01-02' })
  assert.deepEqual(latest.rates, old.standard)
  assert.deepEqual(flexQuote(route, latest)?.rates, old.rates)
})

test('a dated catalog switches both tiers at midnight UTC without another download', () => {
  const after = Date.UTC(2030, 0, 1)
  const row = { rates, flexRates, nextRates: flexRates, nextFlexRates: rates, validUntil: '2029-12-31' }
  assert.deepEqual(currentPrices(row, after - 1), { rates, flexRates })
  assert.deepEqual(currentPrices(row, after), { rates: flexRates, flexRates: rates })
})
