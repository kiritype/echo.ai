import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { TokenReceipt } from '../shared/chat/tokenReceipt.ts'

const standardRates = { input: 4, cacheRead: 0.2, output: 20 }
const flex: TokenReceipt = {
  kind: 'chat',
  position: 1,
  at: 0,
  model: 'gemini-4-carbon',
  provider: 'google',
  requestedTier: 'flex',
  serviceTier: 'flex',
  standardRates,
  rates: { input: 2, cacheRead: 0.1, output: 10 },
  estimatedInput: 30000,
  maxTokens: 4096,
  usage: { input: 20000, cacheRead: 12000, output: 3000, reasoning: 500 },
}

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
    preview: (requestedTier?: TokenReceipt['requestedTier']) =>
      text(
        createElement(ContextStats, {
          spec: {
            estimatedTokens: 20000,
            estimatedInputCostUsd: 0.04,
            estimatedCostUsd: 0.07,
            route: { local: false, requestedTier },
          },
          settings: { contextSize: 32768 },
          room: { prefs: { maxTokens: 3000 } },
        }),
      ),
  }
}

test('Flex comparison reuses measured cache and usage without overriding the reported bill', async (t) => {
  const { receipt } = await renderer(t)
  const text = receipt(flex)
  assert.match(text, /Flex 적용/)
  assert.match(text, /예상 비용 64원 \(\$0\.0472\)/)
  assert.match(text, /일반 대비 Flex 예상 절감액 64원 \(\$0\.0472\)/)
  assert.match(text, /단가 기준 예상 절감액 31원 \(\$0\.0228\)/)
  const reported = receipt({ ...flex, usage: { ...flex.usage, costUsd: 0.05 } })
  assert.match(reported, /제공사 보고액 기준 예상 비용 68원 \(\$0\.05\)/)
  assert.match(reported, /일반 대비 Flex 예상 절감액 64원/)
  const unknown = [
    { ...flex, standardRates: undefined },
    { ...flex, standardRates: { ...standardRates, variable: true } },
    { ...flex, usage: { ...flex.usage, input: undefined } },
    { ...flex, usage: { ...flex.usage, cacheRead: undefined } },
    { ...flex, rates: { ...flex.rates, cacheWrite: 2.5 } },
    { ...flex, usage: { ...flex.usage, cacheWrite: 1000 } },
  ]
  for (const entry of unknown) assert.match(receipt(entry), /Flex 예상 절감액 미확인/)
  assert.match(receipt(flex, unknown[0]), /Flex 예상 절감액 64원 \(\$0\.0472\) \(1\/2건\)/)
})

test('receipts separate roles, requests and actual tiers, including unconfirmed and legacy entries', async (t) => {
  const { receipt } = await renderer(t)
  const regular: TokenReceipt = {
    ...flex,
    requestedTier: 'standard',
    serviceTier: 'standard',
    rates: standardRates,
    standardRates: undefined,
  }
  const fallback: TokenReceipt = { ...regular, requestedTier: 'flex' }
  const unknown = { ...flex, serviceTier: undefined }
  const legacy = { ...regular, serviceTier: undefined, requestedTier: undefined }
  assert.match(receipt(fallback), /Flex 요청 → 일반 적용.*예상 비용 127원/)
  assert.match(receipt(unknown), /Flex 요청 · 적용 미확인.*요청한 등급의 단가로 추정/)
  assert.doesNotMatch(receipt(unknown), /Flex 적용|Flex 예상 절감액/)
  assert.doesNotMatch(receipt(legacy), /Flex|등급|일반 적용/)
  const mixed = receipt(
    flex,
    { ...flex, kind: 'retry' },
    { ...flex, kind: 'memory' },
    regular,
    fallback,
    unknown,
    legacy,
  )
  assert.match(mixed, /대화 · Google AI Studio · gemini-4-carbon · 2건 Flex 적용/)
  assert.match(mixed, /기억·관계 · Google AI Studio · gemini-4-carbon · 1건 Flex 적용/)
  assert.match(mixed, /1건 일반 적용/)
  assert.match(mixed, /1건 Flex 요청 → 일반 적용/)
  assert.match(mixed, /1건 Flex 요청 · 적용 미확인/)
  assert.match(mixed, /일반 대비 Flex 예상 절감액 191원 \(\$0\.1416\)/)
})

test('context estimates label requested tier before usage is known', async (t) => {
  const { preview } = await renderer(t)
  assert.match(preview('flex'), /Flex 요청 · 예상 비용 · 입력 54원/)
  assert.match(preview('standard'), /일반 요청 · 예상 비용/)
  assert.doesNotMatch(preview('flex'), /적용|절감액/)
  assert.doesNotMatch(preview(), /Flex 요청|일반 요청/)
})
