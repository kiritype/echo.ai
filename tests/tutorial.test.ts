import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { connectedSettings, consentScope } from '../shared/models/modelRoutes.ts'
import { keyMask, providers, type ModelOption } from '../shared/types.ts'
import { Store } from '../server/storage/store.ts'
import { blank } from '../src/shared/works.ts'
import { settingsSchema } from '../server/storage/schema.ts'
import { assertModelConsent, forStorage, resolveSettings } from '../server/models/connections.ts'
import {
  initialModels,
  offerTutorial,
  tutorialDraft,
  tutorialOptions,
  tutorialPayload,
  tutorialPrices,
  tutorialQuote,
  type Service,
} from '../src/settings/models/tutorial.ts'

function setup(t: TestContext, provider: Service = 'google') {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const library = store.library(true)
  const saved = connectedSettings(library.settings)
  const connection = {
    id: 'service',
    provider,
    name: providers[provider],
    baseUrl: library.defaults[provider],
    apiKey: 'test-only',
  }
  return { store, library, saved, connection }
}

const google = [
  { id: 'gemini-4-carbon', info: { rates: { input: 4, output: 20 } } },
  { id: 'gemini-3.8-flash', info: { rates: { input: 0.75, output: 3.75 } } },
]

test('first setup only opens automatically on an unconfigured, ready PC', (t) => {
  const { library, saved } = setup(t)
  const ready = { state: 'ready' } as const
  assert.ok(offerTutorial(library, ready, false))
  assert.ok(!offerTutorial(library, ready, true))
  assert.ok(!offerTutorial(library, { state: 'setup' }, false))
  assert.ok(!offerTutorial(library, { ...ready, remote: true }, false))
  assert.ok(!offerTutorial(library, { ...ready, demo: true }, false))
  assert.ok(!offerTutorial({ ...library, settings: saved }, ready, false))
  const configured = { ...library.settings, chat: { ...library.settings.chat, model: 'configured' } }
  assert.ok(!offerTutorial({ ...library, settings: configured }, ready, false))
  const custom = {
    ...library.settings,
    memory: { ...library.settings.memory, baseUrl: 'http://localhost:8080' },
  }
  assert.ok(!offerTutorial({ ...library, settings: custom }, ready, false))
})

test('an example work alone does not suppress the initial guide, but a prior chat does', (t) => {
  const { store } = setup(t)
  const bot = { ...blank(), title: '예시 작품' }
  store.saveBot(bot)
  const ready = { state: 'ready' } as const
  assert.ok(offerTutorial(store.library(true), ready, false))
  store.start(bot)
  assert.ok(!offerTutorial(store.library(true), ready, false))
})

test('only inspected models are offered, preserving separate assignments on both services', (t) => {
  for (const service of ['google', 'openrouter'] as const) {
    const { saved, connection } = setup(t, service)
    const options = tutorialOptions(
      service === 'google'
        ? [...google, { id: 'gemini-3.7-flash' }]
        : [
            { id: 'anthropic/claude-sonnet-5.6' },
            { id: 'anthropic/claude-haiku-5.5' },
            { id: 'google/gemini-3.7-flash' },
            { id: 'a/b:batch' },
          ],
    )
    assert.equal(
      options.some((o) => o.id.endsWith('3.7-flash')),
      service === 'openrouter',
    )
    assert.ok(!options.some((o) => o.id.endsWith(':batch')))
    const selection = initialModels(service, options)
    assert.notEqual(selection.chat, selection.memory)
    const draft = tutorialDraft(saved, connection, selection)
    assert.equal(draft.separate, true)
    assert.equal(saved.connections.length, 1)
    assert.throws(() => tutorialPayload(saved, draft, options, ''), /동의/)
    const changed = tutorialDraft(saved, connection, { ...selection, memory: selection.chat })
    assert.throws(() => tutorialPayload(saved, changed, options, consentScope(draft)), /동의/)
    assert.throws(() => tutorialPayload(saved, draft, [], consentScope(draft)), /목록/)
    const payload = tutorialPayload(saved, draft, options, consentScope(draft))
    assert.equal(payload.chat.apiKey, '')
    assert.equal(payload.memory.apiKey, '')
    assert.equal(payload.connections.length, 2)
    assert.equal(payload.connections[0], saved.connections[0])
    assert.equal(payload.memory.maxTokens, saved.memory.maxTokens)
    const resolved = resolveSettings(settingsSchema.parse(payload), saved)
    for (const role of ['chat', 'memory'] as const) {
      assertModelConsent(resolved, role)
      assert.equal(resolved[role].apiKey, connection.apiKey)
      assert.equal(resolved[role].model, selection[role])
    }
    const same = tutorialPayload(saved, changed, options, consentScope(changed))
    assert.equal(same.separate, true)
    assert.equal(same.chat.model, same.memory.model)
  }
})

test('a saved masked connection can finish setup without replacing its key or duplicating it', (t) => {
  const { saved, connection } = setup(t)
  const previous = {
    ...saved,
    connections: [...saved.connections, connection],
    interval: 7,
    platformPrompt: 'keep',
  }
  const masked = connectedSettings(forStorage(previous, true))
  assert.equal(masked.connections[1].apiKey, keyMask)
  const draft = tutorialDraft(masked, masked.connections[1], initialModels('google', google))
  const payload = tutorialPayload(masked, draft, google, consentScope(draft))
  assert.equal(JSON.stringify(payload).includes(connection.apiKey), false)
  const resolved = resolveSettings(payload, previous)
  assert.equal(resolved.connections?.length, 2)
  assert.equal(resolved.chat.apiKey, connection.apiKey)
  assert.equal(resolved.platformPrompt, 'keep')
  assert.equal(resolved.interval, 7)
})

test('illustrative chat and memory prices use distinct volumes, live rates, and unrounded sums', (t) => {
  const { saved, connection } = setup(t)
  const draft = tutorialDraft(saved, connection, initialModels('google', google))
  const { chat } = tutorialQuote(draft, google[0])
  const { memory } = tutorialQuote(draft, google[1])
  assert.equal(chat, 0.18)
  assert.equal(memory, (6617 * 0.75 + 941 * 3.75) / 1e6)
  const price = tutorialPrices(undefined, false)
  assert.equal(price.format(chat), '243.00원')
  assert.equal(price.format(memory), '11.46원')
  assert.equal(price.format(chat! + memory!), '254.46원')
  assert.equal(price.format(0.75, true), '0.0010125원')
  assert.equal(tutorialPrices(undefined, true).format(0.75, true), '$0.75')
  assert.equal(
    tutorialPrices({ exchangeRate: 1400, extraPercent: 10, currency: 'USD' }, false).format(chat),
    '277.20원',
  )
  const live: ModelOption = { id: google[0].id, info: { rates: { input: 1, output: 2, request: 0.01 } } }
  assert.equal(tutorialQuote(draft, live).chat, 0.04)
  const free = tutorialQuote(draft, { id: 'free', info: { rates: { input: 0, output: 0 } } })
  assert.equal(price.format(free.chat), '0원')
  assert.equal(price.format(tutorialQuote(draft, { id: 'unknown' }).memory), '미확인')
})

test('price selectors show both token quantities and versioned options from the active account', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { TutorialPrices } = await vite.ssrLoadModule('/src/settings/models/TutorialPrices.tsx')
  const { saved, connection } = setup(t, 'openrouter')
  const options = [
    'anthropic/claude-opus-5.6',
    'anthropic/claude-sonnet-5.6',
    'openai/gpt-6.3-astra',
    'google/gemini-4-carbon',
  ].map((id) => ({ id }))
  const draft = tutorialDraft(saved, connection, initialModels('openrouter', options))
  const html = renderToStaticMarkup(createElement(TutorialPrices, { draft, options }))
  for (const label of [
    '대화 모델 선택',
    '기억·관계 모델 선택',
    '20,000',
    '5,000',
    '6,617',
    '941',
    'GPT-6.3 Astra',
    'Claude Opus 5.6',
    'Claude Sonnet 5.6',
    'Gemini 4 Carbon',
    '미확인',
  ])
    assert.ok(html.includes(label), label)
  assert.doesNotMatch(html, /Gemini 4 Neon|3.7 Flash|대화와 동일|test-only/)
})
