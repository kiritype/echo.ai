import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { assertModelConsent } from '../server/models/connections.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { connectedSettings, consentScope } from '../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomModelsValid, roomSettings } from '../shared/models/roomModels.ts'
import { requestBudget } from '../shared/models/modelCatalog.ts'
import { roomReasoning } from '../shared/models/reasoning.ts'
import type { ModelConnection, Room } from '../shared/types.ts'

function fixture(t: TestContext) {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.saveBot(seeds[0])
  return store
}

function beforeUpgrade(store: Store, rooms: Room[]) {
  // 0.1.6 stores room sampling and per-model overrides but has no models field.
  const strip = store.db.prepare("UPDATE rooms SET prefs=json_remove(prefs,'$.models') WHERE id=?")
  for (const room of rooms) strip.run(room.id)
}

test('0.1.6 migration pins even unopened rooms before the first edit, retaining transcripts and branches', (t) => {
  const db = fixture(t)
  const initial = connectedSettings(db.settings)
  const connectionId = initial.chat.connectionId!
  const s = {
    ...initial,
    chat: { ...initial.chat, model: 'first', maxTokens: 2048, temperature: 0.7 },
    memory: { ...initial.memory, model: 'separate', maxTokens: 1024, temperature: 0.25 },
    contextSize: 12000,
    memorySize: 4096,
    separate: true,
  }
  db.saveSettings(s)
  const a = db.start(seeds[0])
  const b = db.start(seeds[0])
  const inputLimit = { connectionId, model: 'first', tokens: 8192 }
  db.savePrefs(a, a.title, { ...a.prefs, inputLimit })
  db.replaceAfter(a.id, a.count, [
    { role: 'user', content: '신호를 보낸다.' },
    { role: 'assistant', content: '등대가 응답한다.' },
  ])
  const original = db.room(a.id)
  beforeUpgrade(db, [a, b])
  const upgraded = new Store(db.db)
  upgraded.saveSettings({
    ...s,
    separate: false,
    chat: { ...s.chat, model: 'second', maxTokens: 4096, temperature: 0.9 },
    contextSize: 16000,
    memorySize: 8192,
  })
  const first = upgraded.room(a.id)
  assert.deepEqual(first, original)
  const third = upgraded.start(seeds[0])
  for (const room of [first, upgraded.room(b.id)]) {
    const pinned = roomSettings(upgraded.settings, room.prefs)
    assert.equal(pinned.chat.model, 'first')
    assert.equal(pinned.memory.model, 'separate')
    assert.equal(pinned.memory.temperature, 0.25)
    assert.equal(requestBudget(pinned, 'memory').output, 1024)
    assert.equal(requestBudget(pinned, 'memory').input, 4096)
    assert.equal(
      requestBudget(pinned, 'chat', room.prefs.maxTokens, room.prefs.inputLimit).input,
      room.id === a.id ? 8192 : 12000,
    )
  }
  assert.equal(third.prefs.models?.chat.model, 'second')
  assert.equal(third.prefs.models?.memory.model, 'second')
  assert.equal(third.prefs.maxTokens, 4096)
  const selected = defaultRoomModels({ ...s, chat: { ...s.chat, model: 'third' } })
  upgraded.savePrefs(first, first.title, { ...first.prefs, models: selected })
  const reopened = new Store(db.db)
  const changed = reopened.room(a.id)
  const fork = reopened.create(seeds[0], changed, changed.count)
  assert.deepEqual(fork.prefs.models, selected)
  assert.equal(roomSettings(reopened.settings, fork.prefs).chat.model, 'third')
  assert.equal(reopened.room(b.id).prefs.models?.chat.model, 'first')
  assert.equal(reopened.room(third.id).prefs.models?.chat.model, 'second')
  const effective = roomSettings(reopened.settings, changed.prefs)
  assert.equal(
    requestBudget(effective, 'chat', changed.prefs.maxTokens, changed.prefs.inputLimit).input,
    12000,
  )
})

test('unconfigured rooms cannot acquire an external model or approval by changing the defaults', (t) => {
  const db = fixture(t)
  const old = db.start(seeds[0])
  beforeUpgrade(db, [old])
  const upgraded = new Store(db.db)
  const chat = {
    ...upgraded.settings.chat,
    provider: 'custom' as const,
    model: 'remote',
    baseUrl: 'https://example.org/api',
    apiKey: 'private-key',
  }
  const next = { ...upgraded.settings, chat, separate: false }
  upgraded.saveSettings({ ...next, externalConsent: consentScope(next) })
  const { prefs } = upgraded.room(old.id)
  assert.ok(!roomModelsValid(upgraded.settings, prefs.models))
  const unset = roomSettings(upgraded.settings, prefs)
  assert.equal(unset.chat.model, '')
  assert.equal(unset.chat.apiKey, '')
  assert.throws(() => assertModelConsent(unset, 'chat'), /다시 선택/)
  const fresh = upgraded.start(seeds[0])
  const selected = roomSettings(upgraded.settings, fresh.prefs)
  assert.equal(selected.chat.apiKey, chat.apiKey)
  assertModelConsent(selected, 'chat')
  assert.doesNotMatch(JSON.stringify(fresh), /private-key|apiKey/)
})

test('legacy credential hydration separates accounts at a shared endpoint before pinning', (t) => {
  const db = fixture(t)
  db.saveSettings({
    ...db.settings,
    separate: true,
    chat: { ...db.settings.chat, model: 'story' },
    memory: { ...db.settings.memory, model: 'record' },
  })
  const room = db.start(seeds[0])
  beforeUpgrade(db, [room])
  const upgraded = new Store(db.db, (state) => {
    state.settings.chat.apiKey = 'private-chat'
    state.settings.memory.apiKey = 'private-memory'
  })
  const { prefs } = upgraded.room(room.id)
  assert.equal(prefs.models?.memory.connectionId, 'legacy-memory')
  assert.doesNotMatch(JSON.stringify(prefs), /private-|apiKey/)
  const selected = roomSettings(upgraded.settings, prefs)
  assert.equal(selected.chat.apiKey, 'private-chat')
  assert.equal(selected.memory.apiKey, 'private-memory')
})

test('room approval is scoped to exact assignments and cannot revive on endpoint replacement or ID reuse', (t) => {
  const db = fixture(t)
  const defaults = connectedSettings(db.settings)
  const remote: ModelConnection = {
    id: 'remote',
    name: '원격',
    provider: 'openai',
    baseUrl: 'https://example.org/api',
    apiKey: 'secret-value',
  }
  const chat = {
    ...defaults.chat,
    connectionId: remote.id,
    provider: remote.provider,
    baseUrl: remote.baseUrl,
    model: 'gpt-5',
    reasoningEffort: 'high' as const,
  }
  const s = { ...defaults, chat, connections: [...defaults.connections, remote], separate: false }
  db.saveSettings({ ...s, externalConsent: consentScope(s) })
  const { prefs } = db.start(seeds[0])
  const pinned = prefs.models!
  assertModelConsent(roomSettings(db.settings, prefs), 'memory')
  assert.doesNotMatch(JSON.stringify(prefs), /secret-value|apiKey/)
  const altered = { ...pinned, chat: { ...pinned.chat, model: 'other' } }
  assert.throws(
    () => assertModelConsent(roomSettings(db.settings, { models: altered }), 'chat'),
    /채팅방 설정 → 입출력에서 외부 전송/,
  )
  const updated = { ...s, chat: { ...chat, model: 'new', reasoningEffort: undefined } }
  db.saveSettings({ ...updated, externalConsent: consentScope(updated) })
  const selected = roomSettings(db.settings, prefs)
  assertModelConsent(selected, 'chat')
  assert.equal(selected.chat.reasoningEffort, 'high')
  const choice = { provider: remote.provider, level: 'low' as const, model: 'gpt-5', connectionId: remote.id }
  assert.deepEqual(roomReasoning(selected, choice), { reasoningEffort: 'low' })
  assert.equal(roomReasoning(selected, { ...choice, model: 'new' }), undefined)
  const oldConnection = db.settings.connections!.find((c) => c.id === remote.id)!
  const moved = 'https://example.org/another'
  db.saveSettings({
    ...updated,
    connections: [...defaults.connections, { ...oldConnection, baseUrl: moved }],
    chat: { ...updated.chat, baseUrl: moved },
  })
  const blocked = () => {
    assert.equal(roomModelsValid(db.settings, pinned), false)
    const invalid = roomSettings(db.settings, prefs)
    assert.equal(invalid.chat.model, '')
    assert.equal(invalid.chat.apiKey, '')
    assert.throws(() => assertModelConsent(invalid, 'chat'), /다시 선택/)
  }
  blocked()
  db.saveSettings(defaults)
  blocked()
  db.saveSettings({ ...s, connections: [...defaults.connections, oldConnection] })
  blocked()
})
