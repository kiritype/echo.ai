import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { flexTarget } from '../shared/models/serviceTier.ts'
import { routerSearchEngines, searchChatPatch } from '../shared/models/searchChat.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import type { ModelConfig, Prefs } from '../shared/types.ts'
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

test('room output settings offer one optional Google web search switch, independent of Flex', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { OutputSettings, outputLimits } = await vite.ssrLoadModule('/src/chat/session/OutputSettings.tsx')
  function render(patch: Partial<Prefs> = {}, route = chat, enabled = true) {
    const settings = {
      chat: route,
      memory: chat,
      separate: true,
      contextSize: 16384,
      ...verifiedFlex({ provider: 'google', model: chat.model }),
      labs: { flex: enabled },
    }
    const prefs = { maxTokens: 3000, temperature: 0.8, loreBudget: 3000, guidance: '', ...patch }
    const room = { prefs }
    const budget = outputLimits(room, prefs, settings)
    const props = { room, prefs, settings, budget, edit: () => {}, link: () => null }
    const html = renderToStaticMarkup(createElement(OutputSettings, props))
    const switches = html.match(/<input[^>]+aria-label="서치챗"[^>]*>/g) ?? []
    assert.equal(switches.length, 1)
    assert.match(switches[0], /role="switch"/)
    return { html, input: switches[0], rates: budget.info.rates }
  }

  const initial = render()
  assert.doesNotMatch(initial.input, /disabled|checked/)
  assert.match(initial.html, /답변 작성·재생성 때만/)
  assert.match(initial.html, /검색어를 Google에 보내며 추가 비용/)
  assert.doesNotMatch(initial.html, /30일간/)
  const target = flexTarget(chat)
  const both = render({ searchChat: true, flex: { chat: target } })
  assert.match(both.input, /checked/)
  assert.doesNotMatch(both.input, /disabled/)
  assert.match(both.html, /프롬프트·대화 맥락·답변을 30일간 보관/)
  assert.match(both.html, /실제 검색 요금은 영수증 추정액과 다를 수/)
  assert.match(both.html, /앱을 종료하면 출처와 검색 제안 링크는 사라집니다/)
  assert.match(both.html, /답변은 자동 삭제되지 않으며/)
  assert.match(both.html, /이후 대화와 기억 정리/)
  assert.match(both.html, /terms#grounding-with-google-search/)
  assert.match(both.html, /Flex와 함께 사용할 수 없으면 자동 재시도 없이 오류/)
  const blocked = render({ searchChat: true, flex: { chat: target } }, chat, false)
  assert.match(blocked.input, /checked/)
  assert.doesNotMatch(blocked.html, /Flex와 함께/)
  assert.equal(blocked.rates, undefined)
  assert.doesNotMatch(render({ searchChat: true, flex: { memory: target } }).html, /Flex와 함께/)
  assert.doesNotMatch(render({ searchChat: false, flex: { chat: target } }).input, /checked/)

  const custom = { ...chat, provider: 'custom' as const, model: 'google/gemini-4-carbon' }
  const inactive = render({ searchChat: true }, custom)
  assert.match(inactive.input, /disabled/)
  assert.doesNotMatch(inactive.input, /checked/)
  assert.doesNotMatch(inactive.html, /30일간/)
  assert.match(inactive.html, /저장한 설정대로 다시 켜집니다/)
  assert.doesNotMatch(render({}, custom).html, /다시 켜집니다/)
})

test('OpenRouter exposes six search methods only for an opted-in connection in each language', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RoomSearchChat } = await vite.ssrLoadModule('/src/chat/session/RoomSearchChat.tsx')
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const router: ModelConfig = {
    ...chat,
    provider: 'openrouter',
    connectionId: 'router',
    model: 'google/gemini-4-carbon',
    baseUrl: 'https://openrouter.ai/api/v1',
  }
  function render(prefs: Partial<Prefs>, route = router) {
    const settings = { chat: route, memory: chat, separate: true }
    return renderToStaticMarkup(createElement(RoomSearchChat, { prefs, settings, edit() {} }))
  }
  const grant = searchChatPatch(router, true)
  assert.doesNotMatch(render({ searchChat: true }), /checked|disabled|<select/)
  assert.doesNotMatch(render(grant, chat), /checked|<select/)
  assert.doesNotMatch(render(grant, { ...router, connectionId: 'other' }), /checked|<select/)
  assert.match(render(grant, { ...router, baseUrl: 'https://example.org' }), /disabled/)
  const legacy = render(grant, { ...router, model: router.model + ':online' })
  assert.match(legacy, /:online/)
  assert.match(legacy, /disabled/)
  assert.doesNotMatch(legacy, /checked|<select/)
  for (const [locale, [title, native, fee]] of Object.entries({
    ko: ['검색 방식', '제공자 자체 검색 우선', '추가 비용'],
    en: ['Search method', 'Prefer provider search', 'Extra charges'],
    ja: ['検索方法', '提供元の検索を優先', '追加料金'],
  })) {
    setPreference(locale)
    const initial = render(grant)
    assert.match(initial, /<option value="auto" selected=""/)
    assert.ok(initial.includes(title) && initial.includes(native) && initial.includes(fee))
    assert.match(initial, /Gemini.*Exa/)
    assert.doesNotMatch(initial, /cloud\.google\.com|aistudio\.google\.com|30\s*(일|days|日)/)
    assert.match(initial, /openrouter\.ai\/docs\/guides\/features\/server-tools\/web-search/)
    assert.deepEqual(
      [...initial.matchAll(/<option value="([^"]+)"/g)].map((m) => m[1]),
      ['auto', 'native', 'exa', 'firecrawl', 'parallel', 'perplexity'],
    )
    for (const engine of routerSearchEngines) {
      const html = render(searchChatPatch(router, true, engine))
      assert.ok(html.includes('<option value="' + engine + '" selected=""'))
      if (engine === 'native') assert.match(html, /role="status".*Exa/)
    }
  }
})

test('Vertex has a separate room opt-in and Google Cloud disclosures in all three languages', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RoomSearchChat } = await vite.ssrLoadModule('/src/chat/session/RoomSearchChat.tsx')
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const vertex: ModelConfig = {
    ...chat,
    provider: 'vertex',
    connectionId: 'vtx',
    baseUrl: vertexUrl('echo-example', 'global'),
  }
  function render(prefs: Partial<Prefs>, route = vertex) {
    const settings = { chat: route, memory: chat, separate: true }
    const html = renderToStaticMarkup(createElement(RoomSearchChat, { prefs, settings, edit() {} }))
    const input = html.match(/<input[^>]+role="switch"[^>]*>/)?.[0]
    assert.ok(input)
    return { input, html }
  }
  const studioOnly = render({ searchChat: true })
  assert.doesNotMatch(studioOnly.input, /disabled|checked/)
  assert.match(studioOnly.html, /이 Vertex AI 연결/)
  assert.doesNotMatch(studioOnly.html, /role="status"/)
  const prefs = { vertexSearchChat: { connectionId: 'vtx', baseUrl: vertex.baseUrl } }
  assert.doesNotMatch(render(prefs, chat).input, /checked/)
  assert.doesNotMatch(render(prefs, { ...vertex, connectionId: 'other' }).input, /disabled|checked/)
  assert.doesNotMatch(
    render(prefs, {
      ...vertex,
      baseUrl: vertexUrl('echo-example', 'us-central1'),
    }).input,
    /disabled|checked/,
  )
  assert.match(render(prefs, { ...vertex, baseUrl: 'https://example.com' }).input, /disabled/)
  for (const [locale, notice] of Object.entries({
    ko: /최대 3일간 보관/,
    en: /up to 3 days/,
    ja: /最長 3 日間保持/,
  })) {
    setPreference(locale)
    const { input, html } = render(prefs)
    assert.match(input, /checked/)
    assert.doesNotMatch(input, /disabled/)
    assert.match(html, notice)
    assert.doesNotMatch(html, /검색 제안|suggested search links|検索候補/)
    assert.match(html, /https:\/\/cloud\.google\.com\/terms\/service-terms/)
    assert.match(html, /https:\/\/cloud\.google\.com\/model-garden\/pricing/)
    assert.doesNotMatch(html, /aistudio\.google\.com|30\s*(일|days|日)/)
  }
})
