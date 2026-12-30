import assert from 'node:assert/strict'
import { test } from 'node:test'
import { summarizeCache } from '../shared/chat/cacheUsage.ts'
import { costUsd } from '../shared/models/modelCatalog.ts'

const rates = { input: 4, cacheRead: 0.2, output: 20 }
const usage = { input: 20_000, cacheRead: 12_000, output: 3_000 }

test('cache totals compare only paired reported inputs and weight hit rate by tokens', () => {
  const stats = summarizeCache([
    { rates, usage },
    { rates, usage: { input: 10_000, cacheRead: 0, cacheWrite: 0 } },
    { usage: { input: 5_000 } },
    { usage: { cacheRead: 1_000 } },
    { usage: { cacheWrite: 17 } },
  ])
  assert.deepEqual(stats.read, { tokens: 13_000, count: 3 })
  assert.deepEqual(stats.write, { tokens: 17, count: 2 })
  assert.deepEqual(stats.hit, { tokens: 12_000, input: 30_000, count: 2, requestsWithRead: 1 })
  assert.deepEqual(stats.excluded, { missing: 3, empty: 0, invalid: 0 })
  assert.deepEqual(stats.saved, { usd: 0.0456, count: 2 })
})

test('a one percent token hit rate can come from one hit in two measured requests', () => {
  const { hit, excluded } = summarizeCache([
    { usage: { input: 10_000, cacheRead: 200 } },
    { usage: { input: 10_000, cacheRead: 0 } },
    { usage: { input: 10_000 } },
  ])
  assert.deepEqual(hit, { tokens: 200, input: 20_000, count: 2, requestsWithRead: 1 })
  assert.deepEqual(excluded, { missing: 1, empty: 0, invalid: 0 })
})

test('savings use only request-time cache price differences, including the premium for writes', () => {
  assert.equal(costUsd(rates, usage), 0.0944)
  const write = { rates: { ...rates, cacheWrite: 5 }, usage: { ...usage, cacheWrite: 2_000 } }
  assert.equal(summarizeCache([write]).saved.usd, 0.0436)
  const cold = { ...write, usage: { ...write.usage, cacheRead: 0, costUsd: 0.2 } }
  assert.deepEqual(summarizeCache([cold]).saved, { usd: -0.002, count: 1 })
  assert.equal(costUsd(cold.rates, cold.usage), 0.2)
  const freeRead = { rates: { ...rates, input: 2, cacheRead: 0 }, usage }
  assert.deepEqual(summarizeCache([freeRead, cold]).saved, { usd: 0.022, count: 2 })
  const balanced = {
    rates: { input: 0.3, cacheRead: 0.1, cacheWrite: 0.5 },
    usage: { input: 2, cacheRead: 1, cacheWrite: 1 },
  }
  assert.deepEqual(summarizeCache([balanced]).saved, { usd: 0, count: 1 })
})

test('unknown cache rates, conditional prices and unreported paid writes cannot inflate savings', () => {
  const { saved } = summarizeCache([
    { usage },
    { usage, rates: { input: 4 } },
    { usage, rates: { ...rates, variable: true } },
    { usage, rates: { ...rates, cacheWrite: 5 } },
    { usage: { ...usage, cacheWrite: 500 }, rates },
    { usage: { input: 10_000, cacheWrite: 500 }, rates: { ...rates, cacheWrite: 5 } },
  ])
  assert.equal(saved.count, 0)
  const zero = summarizeCache([{ usage: { input: 10_000, cacheRead: 0, cacheWrite: 0 }, rates }])
  assert.deepEqual(zero.saved, { usd: 0, count: 1 })
  assert.deepEqual(zero.read, { tokens: 0, count: 1 })
  assert.deepEqual(zero.write, { tokens: 0, count: 1 })
  assert.deepEqual(zero.hit, { tokens: 0, input: 10_000, count: 1, requestsWithRead: 0 })
})

test('zero input and inconsistent cache counters never yield a misleading percentage', () => {
  const stats = summarizeCache([
    { usage: { input: 0, cacheRead: 0 } },
    { usage: { input: 12, cacheRead: 8, cacheWrite: 8 }, rates },
    { usage: { input: 10, cacheRead: -1 }, rates },
    { usage: { cacheRead: 1.5 }, rates },
    { usage: { input: Number.NaN }, rates },
    { usage: { input: 10, cacheRead: 0, cacheWrite: Number.POSITIVE_INFINITY }, rates },
  ])
  assert.deepEqual(stats.hit, { tokens: 0, input: 0, count: 0, requestsWithRead: 0 })
  assert.deepEqual(stats.excluded, { missing: 0, empty: 1, invalid: 5 })
  assert.equal(stats.read.count, 1)
  assert.equal(stats.write.count, 0)
  assert.equal(stats.saved.count, 0)
})
