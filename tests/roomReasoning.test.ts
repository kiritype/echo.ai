import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { settingsSchema } from '../server/storage/schema.ts'
import { Store } from '../server/storage/store.ts'
import { cacheModels, modelInfo } from '../shared/models/modelCatalog.ts'
import { routerOptions, routerParameters } from '../shared/models/openRouterReasoning.ts'
import { modelEffortLevels, roomLevels, roomReasoning } from '../shared/models/reasoning.ts'
import type { Prefs, Settings } from '../shared/types.ts'

const route = { connectionId: 'provider1', provider: 'openrouter' as const, model: 'google/gemini-4-carbon' }
const low = { ...route, level: 'low' as const }

function settings(): Settings {
  const { model, provider, connectionId } = route
  const connection = { id: connectionId, name: '테스트', provider, baseUrl: '', apiKey: '' }
  const chat = { ...connection, connectionId, model, temperature: 0.8, maxTokens: 3000 }
  return settingsSchema.parse({
    connections: [connection],
    chat,
    memory: chat,
    separate: false,
    interval: 1,
    userName: '사용자',
    persona: '',
    contextSize: 16384,
    memorySize: 8192,
  })
}

test('Carbon offers levels before catalog lookup, keeps provider defaults and never leaks across routes', () => {
  const s = settings()
  assert.deepEqual(roomLevels(s), ['low', 'medium', 'high'])
  assert.deepEqual(routerParameters(route.model), {})
  assert.equal(roomReasoning(s, undefined), undefined)
  assert.deepEqual(roomReasoning(s, low), { routerReasoning: 'low' })
  for (const change of [
    { connectionId: 'different' },
    { model: 'another' },
    { provider: 'google' as const },
  ]) {
    assert.equal(roomReasoning({ ...s, chat: { ...s.chat, ...change } }, low), undefined)
  }
  assert.deepEqual(roomLevels({ ...s, chat: { ...s.chat, model: route.model + ':batch' } }), [])
  for (const provider of ['google', 'vertex'] as const) {
    const chat = { ...s.chat, provider, model: 'gemini-4-carbon' }
    const choice = { ...low, provider, model: chat.model }
    assert.deepEqual(roomReasoning({ ...s, chat }, choice), { reasoningEffort: 'low' })
    assert.equal(roomReasoning({ ...s, chat }, { ...choice, level: 'off' }), undefined)
    assert.deepEqual(roomLevels({ ...s, chat: { ...chat, model: 'gemini-2.5-flash' } }), [])
  }
})

test('Helium levels follow the exact AI Studio model and connection selected in a room', () => {
  const base = settings()
  for (const model of ['gemini-helium', 'gemini-4-helium', 'models/gemini-helium']) {
    const chat = { ...base.chat, provider: 'google' as const, model }
    const s = { ...base, chat }
    const levels = ['minimal', 'low', 'medium', 'high', 'xhigh'] as const
    assert.deepEqual(roomLevels(s), levels)
    const selection = { connectionId: route.connectionId, provider: chat.provider, model }
    for (const level of levels)
      assert.deepEqual(roomReasoning(s, { ...selection, level }), { reasoningEffort: level })
    for (const level of ['max', 'off'] as const)
      assert.equal(roomReasoning(s, { ...selection, level }), undefined)
    const other = model === 'gemini-helium' ? 'gemini-4-helium' : 'gemini-helium'
    assert.equal(roomReasoning(s, { ...selection, model: other, level: 'minimal' }), undefined)
    assert.equal(roomReasoning(s, { ...selection, connectionId: 'other', level: 'xhigh' }), undefined)
    for (const provider of ['vertex', 'custom', 'openrouter'] as const)
      assert.deepEqual(roomLevels({ ...s, chat: { ...chat, provider } }), [])
  }
})

test('Google thinking support alone never implies a particular set of levels', () => {
  const common = ['low', 'medium', 'high']
  for (const [id, levels] of [
    ['gemini-4-carbon', common],
    ['gemini-4-neon', [...common, 'xhigh']],
    ['gemini-4-hydrogen', [...common, 'xhigh']],
    ['gemini-3.8-flash', common],
    ['gemini-3.6-flash', ['minimal', ...common]],
    ['gemini-3.5-flash-lite', ['minimal', ...common]],
    ['gemini-3.1-flash-lite', ['minimal', ...common]],
    ['gemini-3.1-pro-preview', common],
    ['gemini-3-flash-preview', ['minimal', ...common]],
    ['gemini-3-pro-preview', ['low', 'high']],
    ['gemini-2.5-flash', []],
    ['gemini-4-helium-preview', []],
    ['gemini-future', []],
  ] as const) {
    const route = { provider: 'google' as const, model: id }
    assert.deepEqual(modelEffortLevels(route, { thinking: true }), levels, id)
    assert.deepEqual(modelEffortLevels(route), levels, id)
    assert.deepEqual(modelEffortLevels(route, { thinking: false }), [], id)
  }
  assert.deepEqual(
    modelEffortLevels({ provider: 'vertex', model: 'gemini-4-neon' }, { thinking: false }),
    common,
  )
})

test('partial and unavailable catalog lookups retain the last flag for the exact Studio connection and ID', () => {
  const s = settings()
  const c = { ...s.connections![0], provider: 'google' as const }
  const second = { ...c, id: 'other' }
  s.connections = [c, second]
  const id = 'gemini-helium'
  s.chat = { ...s.chat, provider: c.provider, model: 'models/' + id }
  s.modelCatalog = cacheModels(s, {
    [c.id]: {
      options: [
        { id, contextSize: 32768, info: { thinking: false } },
        { id: 'gemini-4-helium', info: { thinking: true } },
      ],
    },
    [second.id]: { options: [{ id, info: { thinking: true } }] },
  })
  const partial = { id, info: { maxOutput: 8192 } }
  assert.equal(modelInfo(s, s.chat, partial).thinking, false)
  s.modelCatalog = cacheModels(s, { [c.id]: { options: [partial] } })
  s.modelCatalog = cacheModels(s, {})
  const info = modelInfo(s, s.chat)
  assert.equal(info.thinking, false)
  assert.equal(info.maxInput, 32768)
  assert.equal(info.maxOutput, 8192)
  assert.equal(info.rates?.input, 1.5)
  assert.deepEqual(roomLevels(s), [])
  assert.equal(modelInfo(s, { ...s.chat, model: 'gemini-4-helium' }).thinking, true)
  assert.equal(modelInfo(s, { ...s.chat, connectionId: second.id }).thinking, true)
  s.modelCatalog = cacheModels(s, { [c.id]: { options: [{ id, info: { thinking: true } }] } })
  assert.equal(roomLevels(s).length, 5)
  assert.equal(modelInfo(s, s.chat).maxOutput, 8192)
})

test('saved OpenRouter capabilities override fallbacks and invalidate unsupported room levels', (t) => {
  const s = settings()
  s.chat.routerReasoning = 1024
  const options = routerOptions(route.model, { mandatory: true, supported_efforts: ['medium', 'high'] })
  s.modelCatalog = cacheModels(s, {
    [route.connectionId]: { options: [{ id: route.model, routerOptions: options }] },
  })
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.saveSettings(settingsSchema.parse(s))
  const restored = new Store(store.db).settings
  assert.deepEqual(roomLevels(restored), ['medium', 'high'])
  assert.equal(roomReasoning(restored, low), undefined)
  const choice = roomReasoning(restored, { ...low, level: 'high' })
  assert.deepEqual(choice, { routerReasoning: 'high' })
  assert.deepEqual(routerParameters(route.model, choice.routerReasoning), { reasoning: { effort: 'high' } })
  assert.equal(restored.chat.routerReasoning, 1024)
  assert.deepEqual(roomLevels({ ...restored, chat: { ...restored.chat, model: 'other' } }), [])
})

test('room reasoning controls show the inherited value, the active override and only supported choices', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RoomReasoning } = await vite.ssrLoadModule('/src/chat/session/RoomReasoning.tsx')
  const s = settings()
  const render = (reasoning?: Prefs['reasoning']) =>
    renderToStaticMarkup(createElement(RoomReasoning, { settings: s, prefs: { reasoning }, edit: () => {} }))
  assert.match(render(), /aria-pressed="true">모델 기본값/)
  assert.match(render(), /모델 기본값 · 제공자 기본값/)
  s.chat.routerReasoning = 1024
  assert.match(render(low), /모델 기본값 · 1,024토큰/)
  assert.match(render(low), /aria-pressed="true">낮음/)
  s.modelCatalog = [{ ...route, info: { routerOptions: ['provider', 'medium', 'high'] } }]
  const inactive = render(low)
  assert.match(inactive, /aria-pressed="true">모델 기본값/)
  assert.doesNotMatch(inactive, /낮음|끄기/)
  assert.match(inactive, /보통/)
  s.chat.provider = 'custom'
  assert.doesNotMatch(render(low), /aria-pressed/)
})

test('quick and detailed reasoning pills expose the same supported choices, override and default', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RoomReasoning } = await vite.ssrLoadModule('/src/chat/session/RoomReasoning.tsx')
  const { setPreference, t: message } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const s = settings()
  s.chat.routerReasoning = 1024
  s.modelCatalog = [{ ...route, info: { routerOptions: ['provider', 'medium', 'high', 'off'] } }]
  const compare = settings()
  for (const lang of ['ko', 'en', 'ja']) {
    setPreference(lang)
    const names = ['scope.modelDefault', 'common.medium', 'common.high', 'common.turnOff'].map((key) =>
      message(key),
    )
    for (const [reasoning, active] of [
      [undefined, 0],
      [low, 0],
      [{ ...low, level: 'medium' }, 1],
      [{ ...low, level: 'off' }, 3],
    ] as const) {
      for (const compact of [true, false]) {
        const html = renderToStaticMarkup(
          createElement(RoomReasoning, {
            compact,
            compare: compact ? compare : undefined,
            settings: s,
            prefs: { reasoning },
            edit: () => assert.fail('render modified settings'),
          }),
        )
        assert.doesNotMatch(html, /<select/)
        assert.ok(html.includes('role="group" aria-label="' + message('session.reasoning.effort') + '"'))
        const pills = [
          ...html.matchAll(/<button type="button" aria-pressed="(true|false)">([^<]+)<\/button>/g),
        ]
        assert.deepEqual(
          pills.map(([, , text]) => text),
          names,
        )
        assert.deepEqual(
          pills.filter(([, pressed]) => pressed === 'true').map(([, , text]) => text),
          [names[active]],
        )
        assert.ok(html.includes('1,024'))
        if (compact) assert.ok(html.includes(message('scope.newRoom')))
      }
    }
  }
  s.chat.provider = 'custom'
  const hidden = renderToStaticMarkup(
    createElement(RoomReasoning, { settings: s, prefs: { reasoning: low }, compact: true }),
  )
  assert.match(hidden, /<details class="sp-section model-unavailable"/)
  assert.doesNotMatch(hidden, /<button|<select/)
})
