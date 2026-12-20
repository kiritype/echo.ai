import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { flexTarget } from '../shared/models/serviceTier.ts'
import type { ModelConfig, Prefs } from '../shared/types.ts'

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
  function render(patch: Partial<Prefs> = {}, route = chat) {
    const settings = { chat: route, memory: chat, separate: true, contextSize: 16384 }
    const prefs = { maxTokens: 3000, temperature: 0.8, loreBudget: 3000, guidance: '', ...patch }
    const room = { prefs }
    const budget = outputLimits(room, prefs, settings)
    const props = { room, prefs, settings, budget, edit: () => {}, link: () => null }
    const html = renderToStaticMarkup(createElement(OutputSettings, props))
    const switches = html.match(/<input[^>]+aria-label="서치챗"[^>]*>/g) ?? []
    assert.equal(switches.length, 1)
    assert.match(switches[0], /role="switch"/)
    return { html, input: switches[0] }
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
  assert.doesNotMatch(render({ searchChat: true, flex: { memory: target } }).html, /Flex와 함께/)
  assert.doesNotMatch(render({ searchChat: false, flex: { chat: target } }).input, /checked/)

  const router = { ...chat, provider: 'openrouter' as const, model: 'google/gemini-4-carbon' }
  const inactive = render({ searchChat: true }, router)
  assert.match(inactive.input, /disabled/)
  assert.doesNotMatch(inactive.input, /checked/)
  assert.doesNotMatch(inactive.html, /30일간/)
  assert.match(inactive.html, /저장한 설정대로 다시 켜집니다/)
  assert.doesNotMatch(render({}, router).html, /다시 켜집니다/)
})
