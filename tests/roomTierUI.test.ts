import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { roomFlex, verifiedFlexQuote } from '../shared/models/flexAccess.ts'
import { flexTarget } from '../shared/models/serviceTier.ts'
import type { ModelConfig, ModelInfo, Prefs, Settings } from '../shared/types.ts'
import { verifiedFlex } from './flexFixture.ts'

const chat: ModelConfig = {
  provider: 'google',
  connectionId: 'studio',
  model: 'gemini-4-carbon',
  baseUrl: '',
  apiKey: '',
  temperature: 0.8,
  maxTokens: 3000,
}
const memory = { ...chat, model: 'gemini-3.8-flash' }
const settings = {
  chat,
  memory,
  separate: true,
  contextSize: 16384,
  ...verifiedFlex({ provider: 'google', model: chat.model }, { provider: 'google', model: memory.model }),
}

async function renderer(t: TestContext) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RoomTier } = await vite.ssrLoadModule('/src/chat/session/RoomTier.tsx')
  const { outputLimits } = await vite.ssrLoadModule('/src/chat/session/OutputSettings.tsx')
  const render = (
    flex?: Prefs['flex'],
    models: Pick<
      Settings,
      'chat' | 'memory' | 'separate' | 'contextSize' | 'labs' | 'modelCatalog' | 'featureCatalog'
    > = settings,
  ) => renderToStaticMarkup(createElement(RoomTier, { settings: models, prefs: { flex }, edit: () => {} }))
  return { render, outputLimits, vite }
}

function tiers(html: string) {
  return [...html.matchAll(/aria-label="([^"]+ 처리 등급)"[^>]*>(.*?)<\/div>/g)].map(([, label, buttons]) => [
    label,
    buttons.match(/aria-pressed="true"[^>]*>([^<]+)</)?.[1],
  ])
}

test('a room hides unapproved Flex choices but keeps the explicit standard reset for a saved tier', async (t) => {
  const { render } = await renderer(t)
  const off = { ...settings, labs: { flex: false } }
  assert.doesNotMatch(render(undefined, off), /<button|Flex/)
  const stale = render({ chat: flexTarget(chat) }, off)
  assert.deepEqual(tiers(stale), [['대화 처리 등급', undefined]])
  assert.match(stale, /<button[^>]*aria-pressed="false"[^>]*>일반<\/button>/)
  assert.doesNotMatch(stale, /<button[^>]*>Flex<\/button>/)
  assert.match(stale, /실험실.*일반을 선택하고 저장하세요/)
})

test('a provider quote alone cannot enable Flex on an unverified model', async (t) => {
  const { render } = await renderer(t)
  const models = {
    ...settings,
    ...verifiedFlex({ provider: 'google', model: memory.model }),
    modelCatalog: [{ connectionId: 'studio', model: chat.model, info: { flex: discovered } }],
  }
  assert.deepEqual(tiers(render(undefined, models)), [['기억·관계 처리 등급', '일반']])
  assert.doesNotMatch(render(undefined, { ...models, separate: false }), /<button|Flex/)
})

test('an official Flex entry is usable before the first receipt even without prices', async (t) => {
  const { render } = await renderer(t)
  const route = { ...chat, model: 'gemini-new' }
  const { featureCatalog } = verifiedFlex()
  const entry = { provider: 'google' as const, model: route.model, officialAt: featureCatalog.asOf }
  const draft = { ...settings, featureCatalog: { ...featureCatalog, flex: [entry] }, chat: route }
  assert.equal(roomFlex(draft, route).info?.checkedAt, entry.officialAt)
  assert.equal(verifiedFlexQuote(draft, route, { rates: { input: 4, output: 20 } })?.rates, undefined)
  const html = render({ chat: { provider: 'google', model: route.model, connectionId: 'studio' } }, draft)
  assert.deepEqual(tiers(html), [['대화 처리 등급', 'Flex']])
  assert.match(html, /단가 미확인/)
  assert.doesNotMatch(html, /확인 필요|일반을 선택하고 저장하세요/)
})

test('verified new IDs can use catalog Flex rates before a live price is available', async (t) => {
  const { outputLimits } = await renderer(t)
  const route = { ...chat, model: 'gemini-new' }
  const approved = verifiedFlex({ provider: 'google', model: route.model })
  const reference = {
    revision: approved.featureCatalog.revision,
    asOf: approved.featureCatalog.asOf,
    rates: { input: 4, output: 20 },
    flexRates: { input: 1.5, output: 8 },
  }
  const draft = {
    ...settings,
    ...approved,
    chat: route,
    modelCatalog: [{ model: route.model, connectionId: 'studio', info: { reference } }],
  }
  const room = { prefs: { maxTokens: 3000 } }
  const prefs = {
    ...room.prefs,
    flex: { chat: { provider: 'google', connectionId: 'studio', model: route.model } },
  }
  assert.deepEqual(outputLimits(room, prefs, draft).info.rates, reference.flexRates)
})

test('room tier controls default to standard and keep independent roles on shared or separate models', async (t) => {
  const { render } = await renderer(t)
  const allStandard = [
    ['대화 처리 등급', '일반'],
    ['기억·관계 처리 등급', '일반'],
  ]
  assert.deepEqual(tiers(render()), allStandard)
  const chatOnly = render({ chat: flexTarget(chat) })
  assert.match(chatOnly, /gemini-4-carbon/)
  assert.match(chatOnly, /gemini-3\.8-flash/)
  assert.deepEqual(tiers(chatOnly), [
    ['대화 처리 등급', 'Flex'],
    ['기억·관계 처리 등급', '일반'],
  ])
  const memoryOnly = render({ memory: flexTarget(chat) }, { ...settings, separate: false })
  assert.doesNotMatch(memoryOnly, /gemini-3\.8-flash/)
  assert.deepEqual(tiers(memoryOnly), [
    ['대화 처리 등급', '일반'],
    ['기억·관계 처리 등급', 'Flex'],
  ])
  assert.match(memoryOnly, /기억 갱신이 끝나야/)
  assert.match(memoryOnly, /Flex 지원 · 내장 정보/)
  assert.equal(memoryOnly.match(/입력 2,700원 · 출력 13,500원 \/ 100만/g)?.length, 1)
  assert.deepEqual(tiers(render({ memory: flexTarget(chat) })), allStandard)
  const local = { ...memory, provider: 'lmstudio' as const, model: 'local' }
  const mixed = render({ memory: flexTarget(memory) }, { ...settings, memory: local })
  assert.deepEqual(tiers(mixed), [allStandard[0]])
  assert.doesNotMatch(mixed, /기억·관계 처리 등급/)
  const localOnly = render(undefined, { ...settings, chat: local, memory: local })
  assert.equal(localOnly, '')
})

test('room input price follows the pending chat tier without changing limits or billing it for memory', async (t) => {
  const { outputLimits } = await renderer(t)
  const room = { prefs: { maxTokens: 3000 } }
  const budget = (flex: Prefs['flex']) => outputLimits(room, { ...room.prefs, flex }, settings)
  const standard = budget(undefined)
  const discounted = budget({ chat: flexTarget(chat) })
  assert.equal(standard.info.rates.input, 4)
  assert.equal(discounted.info.rates.input, 2)
  assert.equal(discounted.effective, standard.effective)
  assert.equal(budget({ memory: flexTarget(memory) }).info.rates.input, 4)
  assert.equal(budget({}).info.rates.input, 4)
})

const discovered = {
  provider: 'google',
  supported: true,
  checkedAt: '2026-12-19',
  rates: { input: 1.2, output: 7 },
} satisfies ModelInfo['flex']

test('a verified Flex model uses live rates and keeps an explicit reset after provider withdrawal', async (t) => {
  const { render, outputLimits } = await renderer(t)
  const fresh = { ...chat, model: 'gemini-test' }
  function catalog(model: string, flex: ModelInfo['flex']) {
    return {
      ...settings,
      ...verifiedFlex({ provider: 'google', model }),
      chat: { ...chat, model },
      separate: false,
      modelCatalog: [{ model, connectionId: 'studio', info: { flex } }],
    }
  }
  const models = catalog(fresh.model, discovered)
  const flex = { chat: flexTarget(fresh, discovered) }
  const html = render(flex, models)
  assert.deepEqual(tiers(html), [
    ['대화 처리 등급', 'Flex'],
    ['기억·관계 처리 등급', '일반'],
  ])
  assert.match(html, /Flex 지원 · 자동 조회 2026-12-19/)
  assert.match(html, /입력 1,620원 · 출력 9,450원 \/ 100만/)
  const room = { prefs: { maxTokens: 3000, flex } }
  assert.equal(outputLimits(room, room.prefs, models).info.rates.input, 1.2)
  assert.match(render(flex, catalog(fresh.model, { ...discovered, rates: undefined })), /단가 미확인/)

  const withdrawn = catalog(chat.model, { ...discovered, supported: false, rates: undefined })
  const stale = render({ chat: flexTarget(chat) }, withdrawn)
  assert.deepEqual(tiers(stale), [['대화 처리 등급', undefined]])
  assert.match(stale, /일반을 선택하고 저장하세요/)
  assert.doesNotMatch(render(flex, withdrawn), /일반을 선택하고 저장하세요/)
  assert.deepEqual(tiers(render({}, withdrawn)), [])
})

test('OpenAI offers use provider-neutral timing and do not follow the model to a custom endpoint', async (t) => {
  const { render } = await renderer(t)
  const flex = { ...discovered, provider: 'openai' as const }
  const model = 'gpt-test'
  const official = { ...chat, provider: flex.provider, model, baseUrl: 'https://api.openai.com/v1' }
  const models = {
    ...settings,
    ...verifiedFlex({ provider: 'openai', model }),
    chat: official,
    separate: false,
    modelCatalog: [{ model, connectionId: 'studio', info: { flex } }],
  }
  const preference = { chat: flexTarget(official, flex) }
  const html = render(preference, models)
  assert.equal(tiers(html)[0][1], 'Flex')
  assert.match(html, /대기 시간이 길어질 수/)
  assert.doesNotMatch(html, /1~15분/)
  const local = { ...official, baseUrl: 'http://localhost:1234/v1' }
  const moved = render(preference, { ...models, chat: local })
  assert.match(moved, /일반을 선택하고 저장하세요/)
  assert.doesNotMatch(moved, /Flex 지원 ·|입력 1,620원/)
})

test('model picker and detailed assignments show the live Flex price in the display currency', async (t) => {
  const { vite } = await renderer(t)
  const { ModelAssignments } = await vite.ssrLoadModule('/src/settings/models/ModelAssignments.tsx')
  const { CostDisplayProvider } = await vite.ssrLoadModule('/src/shared/ui/CostDisplay.tsx')
  const draft = {
    ...settings,
    separate: false,
    memorySize: 4096,
    interval: 3,
    connections: [{ id: 'studio', name: 'Studio', provider: 'google', baseUrl: '', apiKey: '' }],
  }
  const options = [{ id: chat.model, info: { flex: discovered } }]
  const registry = { catalogs: { studio: { options } }, canInspect: () => true }
  const value = { currency: 'USD', exchangeRate: 1350, extraPercent: 0 }
  const html = renderToStaticMarkup(
    createElement(
      CostDisplayProvider,
      { value },
      createElement(ModelAssignments, { draft, saved: draft, registry }),
    ),
  )
  assert.match(html, /Flex 지원 · 자동 조회 2026-12-19/)
  assert.match(html, /Flex 입력 \$1\.2 · 출력 \$7 \/ 100만/)
  assert.match(html, /일반 입력 \$4 · 출력 \$20 \/ 100만/)
  assert.match(html, /입출력에서 대화와 기억 등급을 따로 선택/)
  assert.doesNotMatch(html, /내장 정보|1,620원/)
})
