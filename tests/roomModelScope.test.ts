import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { connectedSettings, consentScope } from '../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomSettings } from '../shared/models/roomModels.ts'
import { copyRoomModels, roomModelIssue } from '../src/chat/session/roomModelEdits.ts'
import { mergeSession } from '../src/chat/roomDraft.ts'
import { roomValues, roomPatch, parseSettingsFile, writeSettingsFile } from '../src/settings/settingsFile.ts'

function setup(t: test.TestContext) {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  db.saveBot(seeds[0])
  const saved = connectedSettings(db.settings)
  const chat = { ...saved.chat, model: 'story-a', maxTokens: 2048 }
  const s = { ...saved, chat, memory: chat, separate: false }
  db.saveSettings(s)
  const room = db.start(seeds[0])
  const provider = 'openai' as const
  const connection = {
    id: 'remote-b',
    provider,
    name: 'Second account',
    apiKey: 'synthetic-secret',
    baseUrl: 'https://models.invalid/v1',
  }
  const next = {
    ...s,
    connections: [...s.connections, connection],
    chat: { ...chat, ...connection, connectionId: connection.id, model: 'story-b', maxTokens: 4096 },
    memory: { ...chat, model: 'memory-b' },
    separate: true,
  }
  const defaults = { ...next, externalConsent: consentScope(next) }
  return { room, defaults }
}

test('copying the new-chat defaults never transfers approval for a new destination', (t) => {
  const { room, defaults } = setup(t)
  const original = roomSettings(defaults, room.prefs)
  const models = copyRoomModels(defaults, original)
  assert.equal(models.chat.model, 'story-b')
  assert.equal(models.memory.model, 'memory-b')
  assert.equal(models.externalConsent, undefined)
  assert.doesNotMatch(JSON.stringify(models), /synthetic-secret|apiKey/)
  const draft = { ...room.prefs, models }
  const effective = roomSettings(defaults, draft)
  assert.equal(roomModelIssue(effective, draft, room.prefs), 'scope.confirm')
  const approved = defaultRoomModels({ ...effective, externalConsent: consentScope(effective) })
  const prefs = { ...draft, models: approved }
  const settings = roomSettings(defaults, prefs)
  assert.equal(roomModelIssue(settings, prefs, room.prefs), undefined)
  assert.equal(settings.chat.model, 'story-b')
  assert.equal(prefs.maxTokens, 2048)
  assert.equal(original.chat.model, 'story-a')
  const text = writeSettingsFile('room', roomValues(settings, prefs, undefined))
  assert.doesNotMatch(
    text,
    /synthetic-secret|remote-b|connectionId|models|externalConsent|apiKey|story-b|memory-b/,
  )
  assert.throws(() => parseSettingsFile('room', text.replace('"values": {', '"values": {"models": {},')))
  const reset = roomPatch(settings, prefs, roomValues(settings, prefs, undefined, true))
  assert.equal(reset.models, undefined)
  assert.equal(reset.maxTokens, 4096)
  assert.deepEqual({ ...prefs, ...reset }.models, approved)
})

test('a concurrent model change conflicts with a local selection but not with an edit to the notes', (t) => {
  const { room, defaults } = setup(t)
  const prefs = { ...room.prefs, models: copyRoomModels(defaults, roomSettings(defaults, room.prefs)) }
  const latest = {
    ...room,
    prefs: {
      ...room.prefs,
      models: defaultRoomModels({ ...defaults, chat: { ...defaults.chat, model: 'story-c' } }),
    },
  }
  const conflict = mergeSession(room, { ...room, prefs }, latest)
  assert.equal(conflict.conflict, true)
  assert.equal(conflict.prefs.models?.chat.model, 'story-b')
  const other = mergeSession(room, { ...room, prefs: { ...room.prefs, note: 'edited' } }, latest)
  assert.equal(other.conflict, false)
  assert.equal(other.prefs.models?.chat.model, 'story-c')
  assert.equal(other.prefs.note, 'edited')
})

test('scope comparison uses the active room and new-chat defaults without exposing credentials', async (t) => {
  const { room, defaults } = setup(t)
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SessionPanel } = await vite.ssrLoadModule('/src/chat/session/SessionPanel.tsx')
  const { setPreference, t: translate } = await vite.ssrLoadModule('/src/i18n/index.ts')
  for (const lang of ['ko', 'en', 'ja']) {
    setPreference(lang)
    const panel = renderToStaticMarkup(
      createElement(SessionPanel, { room, settings: defaults, active: 'general', bot: seeds[0] }),
    )
    for (const key of ['scope.newRoom', 'scope.shared', 'scope.workCopy', 'scope.roomCopy', 'scope.title'])
      assert.ok(panel.includes(translate(key)), lang + ' ' + key)
    const copied = translate('scope.workCopy')
    assert.ok(copied.includes(translate('session.shortcuts.thisChat')), lang + ' room-local copy')
    for (const active of ['output', 'memory']) {
      const prefs = { ...room.prefs, loreBudget: 777, summaryGuide: 'edited' }
      const editor = renderToStaticMarkup(
        createElement(SessionPanel, { room: { ...room, prefs }, settings: defaults, active, bot: seeds[0] }),
      )
      assert.ok(editor.includes(copied), lang + ' ' + active)
    }
    assert.match(panel, /story-a/)
    assert.match(panel, /story-b/)
    assert.match(panel, /memory-b/)
    assert.doesNotMatch(panel, /synthetic-secret|models.invalid|apiKey|externalConsent|type="password"/)
  }
})
