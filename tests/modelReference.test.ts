import assert from 'node:assert/strict'
import { test } from 'node:test'
import source from '../model-catalog.json' with { type: 'json' }
import { referenceSchema } from '../server/models/referenceSchema.ts'
import { modelInfo } from '../shared/models/modelCatalog.ts'
import { currentPrices, referenceEntry, referenceProvider } from '../shared/models/reference.ts'
import { modelEffortLevels } from '../shared/models/reasoning.ts'
import { flexQuote, type FlexInfo } from '../shared/models/serviceTier.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'

const doc = referenceSchema.parse(source)
const rates = { input: 2, output: 8 }
const flexRates = { input: 1, output: 4 }
const version = { asOf: '2030-01-01', revision: doc.revision + 1 }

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
