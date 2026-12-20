import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('room controls and keyword preview show one conditional entry, with settings scoped to the room', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { OutputSettings, outputLimits } = await vite.ssrLoadModule('/src/chat/session/OutputSettings.tsx')
  const { KeywordResult } = await vite.ssrLoadModule('/src/editor/lore/KeywordResult.tsx')
  const chat = { provider: 'lmstudio', connectionId: 'local', model: 'example', baseUrl: '', apiKey: '' }
  const settings = { chat, memory: chat, separate: true, contextSize: 16384 }
  const prefs = {
    maxTokens: 3000,
    temperature: 0.8,
    loreBudget: 4000,
    guidance: '',
    loreVariables: { rail: '0' },
  }
  const room = { prefs }
  const budget = outputLimits(room, prefs, settings)
  const props = { room, prefs, settings, budget, edit: () => {}, link: () => null }
  const source = '{{#when::{{getvar::rail}}::is::1}}기차{{/when}}'
  const conditional = {
    parts: [source],
    order: [[0, 0, source.length]],
    variables: [
      { name: 'rail', label: '철도', kind: 'toggle', value: '1' },
      { name: 'locale', label: '언어', kind: 'choice', choices: ['en', 'ko'], value: 'ko' },
      { name: 'day', label: '날짜', kind: 'date', field: 'clock' },
      { name: 'year', label: '학년도', kind: 'schoolYear', fromDate: 'day', startMonth: 4 },
    ],
  }
  const entry = {
    id: 'x',
    title: '경로',
    always: true,
    enabled: true,
    keywords: [],
    conditional,
    content: '',
  }
  const draft = { title: '예시', lore: [entry], characters: [] }
  const html = renderToStaticMarkup(createElement(OutputSettings, { ...props, lore: draft.lore }))
  assert.match(html, /조건부 로어/)
  assert.match(html, /aria-label="철도"/)
  assert.doesNotMatch(html, /aria-label="철도"[^>]*checked/)
  assert.match(html, /언어/)
  assert.match(html, /type="date"/)
  assert.match(html, /학년도/)
  assert.doesNotMatch(html, /getvar/)
  assert.doesNotMatch(renderToStaticMarkup(createElement(OutputSettings, props)), /조건부 로어/)
  const check = renderToStaticMarkup(
    createElement(KeywordResult, { draft, entry, userName: '손님', sentence: '' }),
  )
  assert.match(check, /기차/)
  assert.doesNotMatch(check, /getvar/)
})
