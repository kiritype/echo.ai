import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { defaultPrompts, type Prefs, type Settings } from '../shared/types.ts'
import { selectModel, shareMemory } from '../shared/models/modelChoices.ts'
import { connectedSettings, consentScope } from '../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomSettings } from '../shared/models/roomModels.ts'
import { roomChoices } from '../src/chat/session/roomModelEdits.ts'

const local = { id: 'local', name: 'Local', provider: 'lmstudio' as const, baseUrl: '', apiKey: '' }
const studio = { id: 'studio', name: 'Studio', provider: 'google' as const, baseUrl: '', apiKey: 'test-key' }
const chat = { ...studio, connectionId: studio.id, model: 'gemini-4-carbon', maxTokens: 8192, temperature: 1 }
const memory = { ...chat, ...local, connectionId: local.id, model: 'example' }
const defaults = {
  ...defaultPrompts,
  userName: '',
  persona: '',
  interval: 1,
  contextSize: 16384,
  memorySize: 8192,
  connections: [local, studio],
  chat,
  memory,
  separate: true,
  recentModels: [
    { connectionId: 'deleted', model: 'stale' },
    { connectionId: 'local', model: 'example' },
  ],
  modelFavorites: [{ connectionId: 'studio', model: 'example' }],
} satisfies Settings

test('quick model choices preserve connection identity, sharing, and explicit room approval', () => {
  const approved = { ...defaults, externalConsent: consentScope(defaults) }
  const settings = connectedSettings(approved)
  const options = roomChoices(settings, defaults, settings.connections)
  assert.deepEqual(
    options.filter((opt) => opt.model === 'example'),
    [
      { connectionId: 'studio', model: 'example' },
      { connectionId: 'local', model: 'example' },
    ],
  )
  assert.ok(!options.some((opt) => opt.model === 'stale'))
  assert.doesNotMatch(JSON.stringify(options), /apiKey|test-key/)
  const changed = selectModel(settings, 'memory', options[0])
  const snapshot = defaultRoomModels(changed)
  assert.equal(snapshot.externalConsent, undefined)
  assert.equal(snapshot.memory.connectionId, studio.id)
  assert.equal(roomSettings(approved, { models: snapshot }).externalConsent, undefined)
  assert.equal(defaultRoomModels(shareMemory(changed, true)).memory.model, chat.model)
  assert.equal(settings.memory.connectionId, local.id)
})

test('quick settings use the active draft in each locale and keep unavailable controls discoverable', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { QuickSettings } = await vite.ssrLoadModule('/src/chat/session/QuickSettings.tsx')
  const { setPreference, t: message } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const models = defaultRoomModels({ ...defaults, externalConsent: consentScope(defaults) })
  function render(patch: Partial<Prefs>, base: Settings = defaults) {
    const prefs = { models, maxTokens: 3072, ...patch }
    const settings = roomSettings(base, prefs)
    return renderToStaticMarkup(
      createElement(QuickSettings, {
        defaults: base,
        settings,
        prefs,
        edit: () => assert.fail('render modified settings'),
        go() {},
      }),
    )
  }
  for (const lang of ['ko', 'en', 'ja']) {
    setPreference(lang)
    const html = render({
      searchChat: true,
      reasoning: { provider: studio.provider, connectionId: studio.id, model: chat.model, level: 'low' },
    })
    for (const key of [
      'quickSettings.title',
      'quickSettings.compare',
      'quickSettings.details',
      'quickSettings.memory',
    ])
      assert.ok(html.includes(message(key)), lang + ' ' + key)
    assert.match(html, /type="number"[^>]*value="3072"/)
    assert.match(html, /value="low" selected=""/)
    assert.match(html, /role="switch"[^>]*checked/)
    assert.match(html, /<optgroup label="Local">/)
    assert.doesNotMatch(html, /test-key|stale|apiKey|pick-review/)
    const pending = render({ models: defaultRoomModels(defaults) })
    assert.match(pending, /<details[^>]*open[^>]*>.*pick-review/)
    assert.ok(pending.includes(message('scope.consent')))
    const shared = render({
      models: defaultRoomModels({ ...defaults, chat: memory, separate: false }),
      searchChat: true,
    })
    assert.match(shared, /value="shared" selected=""/)
    assert.equal(shared.match(/<details class="sp-section model-unavailable"[^>]*><summary>/g)?.length, 2)
    assert.doesNotMatch(shared, /<details[^>]*open|role="switch"[^>]*checked/)
    assert.ok(shared.includes(message('session.search.dormantPreference')))
    assert.match(render({ maxTokens: 60 }), /aria-invalid="true"/)
    const broken = render({}, { ...defaults, connections: [local] })
    assert.match(broken, /role="alert"/)
    assert.doesNotMatch(broken, /<optgroup|pick-review/)
  }
})
