import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { TokenReceipt } from '../shared/chat/tokenReceipt.ts'

const base: TokenReceipt = {
  kind: 'chat',
  position: 1,
  at: 0,
  model: 'gemini-4-carbon',
  provider: 'google',
  requestedTier: 'flex',
  serviceTier: 'flex',
  standardRates: { input: 4, output: 20, cacheRead: 0.2 },
  rates: { input: 2, output: 10, cacheRead: 0.1 },
  estimatedInput: 30000,
  maxTokens: 4096,
  usage: { input: 20000, cacheRead: 12000, output: 3000 },
}

const query = (queries?: number): TokenReceipt => ({
  ...base,
  searchChat: { queries, unitUsd: 0.014, billing: 'query' },
})
const grounded = (queries?: number): TokenReceipt => ({
  ...base,
  model: 'gemini-2.5-flash-lite',
  searchChat: { queries, unitUsd: 0.035, billing: 'request' },
})

async function renderer(t: TestContext) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { ReceiptDetails } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const { ContextStats } = await vite.ssrLoadModule('/src/chat/context/ContextPreview.tsx')
  const text = (child: ReturnType<typeof createElement>) =>
    renderToStaticMarkup(child)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
  return {
    receipt: (...entries: TokenReceipt[]) => text(createElement(ReceiptDetails, { entries })),
    preview: (searchChat?: boolean) =>
      text(
        createElement(ContextStats, {
          spec: {
            estimatedTokens: 20000,
            estimatedInputCostUsd: 0.04,
            estimatedCostUsd: 0.07,
            route: { local: false, searchChat, requestedTier: 'flex' },
          },
          settings: { contextSize: 32768 },
          room: { prefs: { maxTokens: 3000 } },
        }),
      ),
  }
}

test('the shown query estimate is separate from token costs and Flex savings, with no billing ceiling', async (t) => {
  const { receipt, preview } = await renderer(t)
  const text = receipt(query(3))
  assert.match(text, /서치챗 켜짐 · 표시된 검색어 3개/)
  assert.match(text, /검색어당 19원 \(\$0\.014\) · 표시된 내역이 모두 유료일 때 57원 \(\$0\.042\)/)
  assert.match(text, /토큰 예상 비용 64원 \(\$0\.0472\)/)
  assert.match(text, /일반 대비 Flex 예상 절감액 64원 \(\$0\.0472\)/)
  assert.match(text, /무료 한도와 응답에 표시되지 않은 검색어/)
  assert.doesNotMatch(text, /최대|상한|\$0\.0892/)
  assert.match(preview(true), /Flex 요청 · 토큰 예상 비용.*서치챗 켜짐 · Google 검색료는 별도/)
  assert.doesNotMatch(preview(), /서치챗|Google 검색료/)
  assert.doesNotMatch(receipt(base), /서치챗|Google 검색료|토큰 예상 비용/)
})

test('request billing counts a grounded response once even without a query count', async (t) => {
  const { receipt } = await renderer(t)
  for (const entry of [grounded(4), grounded()]) {
    const text = receipt(entry)
    assert.match(text, /응답 단위 검색 1건/)
    assert.match(text, /검색 응답당 47원 \(\$0\.035\) · 표시된 내역이 모두 유료일 때 47원 \(\$0\.035\)/)
    assert.doesNotMatch(text, /표시되지 않은 검색어|검색어당/)
  }
  for (const entry of [query(0), grounded(0)]) {
    assert.match(receipt(entry), /표시된 검색어 0개/)
    assert.doesNotMatch(receipt(entry), /모두 유료일 때|응답 단위 검색/)
  }
  assert.match(receipt(query()), /검색어 수 미확인.*검색료 미확인/)
  assert.match(
    receipt({ ...base, searchChat: { queries: 2, billing: 'query' } }),
    /표시된 검색어 2개.*검색료 미확인/,
  )
})

test('room and model totals use historical rates, disclose missing data and skip disabled turns', async (t) => {
  const { receipt } = await renderer(t)
  const text = receipt(query(2), grounded(4), query(), base, { ...base, kind: 'memory' })
  assert.match(text, /서치챗 허용 3건 · 표시된 검색어 6개 \(2\/3건\) · 응답 단위 검색 1건/)
  assert.match(text, /계산 가능한 내역이 모두 유료일 때 85원 \(\$0\.063\) 검색료 미확인 1건/)
  assert.match(text, /서치챗 허용 2건 · 표시된 검색어 2개 \(1\/2건\).*모두 유료일 때 38원/)
  const changed = receipt(query(1), { ...base, searchChat: { queries: 1, unitUsd: 0.02, billing: 'query' } })
  assert.match(changed, /모두 유료일 때 46원 \(\$0\.034\)/)
  assert.doesNotMatch(changed, /검색어당/)
})
