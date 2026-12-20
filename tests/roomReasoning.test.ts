import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { settingsSchema } from '../server/storage/schema.ts'
import { Store } from '../server/storage/store.ts'
import { cacheModels } from '../shared/models/modelCatalog.ts'
import { routerOptions, routerParameters } from '../shared/models/openRouterReasoning.ts'
import { roomLevels, roomReasoning } from '../shared/models/reasoning.ts'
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
  assert.match(render(), /aria-pressed="true">전체 설정/)
  assert.match(render(), /전체 설정 · 제공자 기본값/)
  s.chat.routerReasoning = 1024
  assert.match(render(low), /전체 설정 · 1,024토큰/)
  assert.match(render(low), /aria-pressed="true">낮음/)
  s.modelCatalog = [{ ...route, info: { routerOptions: ['provider', 'medium', 'high'] } }]
  const inactive = render(low)
  assert.match(inactive, /aria-pressed="true">전체 설정/)
  assert.doesNotMatch(inactive, /낮음|끄기/)
  assert.match(inactive, /보통/)
  s.chat.provider = 'custom'
  assert.doesNotMatch(render(low), /aria-pressed/)
})
