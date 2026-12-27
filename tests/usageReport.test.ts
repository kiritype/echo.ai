import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { usageReport } from '../server/chat/usageReport.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { TokenReceipt } from '../shared/chat/tokenReceipt.ts'
import { analyzeUsage, cost, dateRange, metricValue } from '../src/usage/analysis.ts'

const midnight = new Date(2024, 2, 1).getTime()
const all = { bot: '', model: '', kind: '', day: '', from: '', to: '' }
const receipt: TokenReceipt = {
  at: midnight,
  kind: 'chat',
  model: 'sample',
  provider: 'custom',
  maxTokens: 400,
  position: 1,
  estimatedInput: 500,
  usage: { input: 100, cacheRead: 30, output: 20, reasoning: 5, visible: 15 },
  rates: { input: 2, cacheRead: 1, output: 4, reasoning: 6, request: 0.01 },
}

function fixture(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.saveBot(seeds[0])
  const room = store.create(seeds[0])
  const add = (patch: Partial<TokenReceipt>, id = room.id) => store.saveReceipt(id, { ...receipt, ...patch })
  const report = () => usageReport(store.db, midnight)
  return { store, room, add, report }
}

test('statistics combine retained calls once, use historical prices and do not return receipt contents', (t) => {
  const { add, report, store } = fixture(t)
  add({
    batchId: 'synthetic-private-batch',
    loreReport: {
      included: [{ id: 'item', title: 'synthetic-private-lore', trigger: 'input', tokens: 1 }],
      excluded: [],
    },
    searchChat: { billing: 'query', queries: 2, unitUsd: 0.05 },
  })
  add({ rates: { input: 1, output: 2 }, searchChat: { billing: 'request', unitUsd: 0.125 } })
  add({ usage: { costUsd: 0 }, failed: true, searchChat: { billing: 'query' } })
  add({ usage: { costUsd: 0.04, input: 0, output: 0 } })
  add({ usage: { output: 6 } })
  store.db.exec('PRAGMA query_only=ON')
  const result = report()
  assert.equal(result.groups.length, 1)
  assert.doesNotMatch(
    JSON.stringify(result),
    /synthetic-private|loreReport|messageId|batchId|estimatedInput|position|rates|"at"/,
  )
  const { total: sum } = analyzeUsage(result, all, 'bot')
  assert.equal(sum.requests, 5)
  assert.equal(sum.failed, 1)
  assert.equal(sum.input, 200)
  assert.equal(sum.inputs, 3)
  assert.equal(sum.output, 46)
  assert.equal(sum.outputs, 4)
  assert.equal(metricValue(sum, 'tokens'), 246)
  assert.equal(sum.reasoning, 10)
  assert.equal(sum.cacheRead, 60)
  assert.equal(sum.reported, 2)
  assert.equal(sum.reportedUsd, 0.04)
  assert.equal(sum.estimated, 2)
  assert.ok(Math.abs(cost(sum)! - (0.05 + (260 + 140) / 1e6)) < 1e-10)
  assert.equal(sum.searches, 3)
  assert.equal(sum.pricedSearches, 2)
  assert.equal(sum.searchUsd, 0.225)
})

test('OpenRouter tool calls retain reported totals, keep missing counts unknown and never add Google fees', (t) => {
  const { add, report } = fixture(t)
  for (const queries of [0, 2, undefined]) {
    add({ provider: 'openrouter', usage: { costUsd: 0.02 }, searchChat: { routerEngine: 'auto', queries } })
  }
  const sum = report().groups[0].totals
  assert.equal(sum.routerSearches, 3)
  assert.equal(sum.routerCounted, 2)
  assert.equal(sum.routerQueries, 2)
  assert.equal(sum.searches, 0)
  assert.equal(sum.searchUsd, 0)
  assert.equal(cost(sum), 0.06)
})

test('work, provider, connection, tier, purpose and PC-local date filters stay independent', (t) => {
  const { add, report, store } = fixture(t)
  store.saveBot(seeds[1])
  const other = store.create(seeds[1])
  add({ at: midnight - 1, connectionId: 'first', requestedTier: 'flex', serviceTier: 'flex' })
  add({ kind: 'retry', connectionId: 'first', requestedTier: 'flex', serviceTier: 'standard' })
  add({ kind: 'memory', failed: true, connectionId: 'second' })
  add({ provider: 'openai' }, other.id)
  const data = report()
  assert.equal(data.today, '2024-03-01')
  assert.deepEqual(dateRange('month', data.today), { from: data.today, to: data.today })
  assert.deepEqual(dateRange('week', data.today), { from: '2024-02-24', to: data.today })
  assert.equal(dateRange('recent', data.today).from, '2024-02-01')
  assert.equal(analyzeUsage(data, all, 'bot').rows.length, 2)
  assert.equal(analyzeUsage(data, all, 'model').rows.length, 2)
  assert.equal(analyzeUsage(data, all, 'kind').rows.length, 3)
  assert.equal(analyzeUsage(data, all, 'route').rows.length, 4)
  const work = { ...all, bot: seeds[0].id, model: 'custom:sample' }
  const selected = analyzeUsage(data, { ...work, day: '2024-02-29' }, 'model')
  assert.deepEqual(
    selected.days.map(([day]) => day),
    ['2024-02-29', '2024-03-01'],
  )
  assert.equal(selected.total.requests, 1)
  assert.equal(selected.month.requests, 2)
  assert.equal(
    analyzeUsage(data, { ...work, kind: 'memory', from: data.today, to: data.today }, 'kind').total.failed,
    1,
  )
  assert.equal(analyzeUsage(data, { ...work, kind: 'retry', to: '2024-02-29' }, 'kind').rows.length, 0)
})

test('branches, session renames and deletes count only receipts still stored for each session', (t) => {
  const { add, report, store, room } = fixture(t)
  assert.equal(report().groups.length, 0)
  add({ detached: true })
  add({ kind: 'retry' })
  const branch = store.create(seeds[0], room, room.count)
  assert.equal(analyzeUsage(report(), all, 'room').rows.length, 1)
  add({ kind: 'memory', failed: true }, branch.id)
  store.db.prepare('UPDATE rooms SET title=? WHERE id=?').run('새 세션', room.id)
  const result = analyzeUsage(report(), all, 'room')
  assert.equal(result.rows.length, 2)
  assert.equal(result.total.requests, 3)
  assert.equal(result.rows[0].id, room.id)
  store.deleteRoom(room.id)
  assert.equal(analyzeUsage(report(), all, 'room').total.requests, 1)
  store.deleteRoom(branch.id)
  assert.equal(report().groups.length, 0)
})

test('large histories collapse into daily groups and do not lose sub-cent costs', (t) => {
  const { room, report, store } = fixture(t)
  store.db
    .prepare(
      `WITH RECURSIVE series(n) AS (VALUES (1) UNION ALL SELECT n+1 FROM series WHERE n < 10000)
    INSERT INTO token_receipts(room_id,body) SELECT ?,? FROM series`,
    )
    .run(room.id, JSON.stringify({ ...receipt, usage: { input: 1, output: 0, costUsd: 0.000001 } }))
  const data = report()
  assert.equal(data.groups.length, 1)
  const { totals } = data.groups[0]
  assert.equal(totals.inputs, 10000)
  assert.equal(totals.requests, 10000)
  assert.ok(Math.abs(cost(totals)! - 0.01) < 1e-10)
})

test('dashboard renders empty and unknown states separately from a genuine zero price', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { UsageDashboard } = await vite.ssrLoadModule('/src/usage/UsagePage.tsx')
  const { store, report, add } = fixture(t)
  const render = () =>
    renderToStaticMarkup(createElement(UsageDashboard, { report: report(), library: store.library() }))
  assert.match(render(), /아직 영수증이 없습니다/)
  add({ usage: {} })
  const unknown = render()
  assert.match(unknown, /비용 미확인 1건 제외/)
  assert.doesNotMatch(unknown, /(?:>|비용 )0원/)
  add({ usage: { costUsd: 0 } })
  assert.equal(cost(report().groups[0].totals), 0)
  const known = render()
  assert.match(known, /제공사 보고 1건/)
  assert.match(known, /요청당 0원/)
  assert.match(known, /2024-03-01 · 비용 0원 · 일부 미확인/)
  assert.match(known, /이 작품의 세션별 내역 보기/)
  assert.doesNotMatch(known, /장면 설명|완성된 그림/)
})
