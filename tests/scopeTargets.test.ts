import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { connectedSettings } from '../shared/models/modelRoutes.ts'
import { defaultRoomModels } from '../shared/models/roomModels.ts'
import type { Prefs } from '../shared/types.ts'

async function fixture(t: test.TestContext) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SessionPanel } = await vite.ssrLoadModule('/src/chat/session/SessionPanel.tsx')
  const { RoomCast } = await vite.ssrLoadModule('/src/chat/session/RoomCast.tsx')
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  const bot = { ...seeds[0], speakerFormat: '**NPC |**' }
  db.saveBot(bot)
  const room = db.start(bot)
  const base = connectedSettings(db.settings)
  const connection = { ...base.connections[0], provider: 'google' as const }
  const route = { connectionId: connection.id, model: 'gemini-4-carbon' }
  const chat = { ...base.chat, ...connection, ...route }
  const settings = { ...base, chat, memory: chat, separate: false, connections: [connection] }
  const models = defaultRoomModels(settings)
  const cast = createElement(RoomCast, { botId: bot.id, characters: bot.characters })
  function panel(active: string, patch: Partial<Prefs> = {}) {
    const prefs = { ...room.prefs, models, ...patch }
    return renderToStaticMarkup(
      createElement(SessionPanel, { settings, active, bot, cast, room: { ...room, prefs } }),
    )
  }
  return { panel, settings, models, route, bot }
}

test('comparison rows point to one precise editor or explanation across model states', async (t) => {
  const { panel, settings, models } = await fixture(t)
  const empty = { ...settings.chat, model: '' }
  for (const snapshot of [
    models,
    defaultRoomModels({ ...settings, separate: true }),
    defaultRoomModels({ ...settings, chat: empty }),
    { ...models, binding: 'stale' },
  ]) {
    const render = (tab: string) => panel(tab, { models: snapshot })
    const overview = render('general')
    const rows = [...overview.matchAll(/data-scope-tab="([^"]+)" data-scope-jump="([^"]+)"/g)]
    const tabs = new Map([...new Set(rows.map(([, tab]) => tab))].map((tab) => [tab, render(tab)]))
    const targets = rows.map(([, , id]) => id)
    for (const required of [
      'inputLimit',
      'maxTokens',
      'temperature',
      'memoryOutput',
      'memoryPromptOverride',
      'speakerFormat',
      'searchMode',
    ])
      assert.ok(targets.includes(required), required)
    assert.equal(new Set(targets).size, targets.length)
    for (const [, tab, id] of rows) {
      const anchors = tabs.get(tab)!.split('data-scope-target="' + id + '"').length - 1
      assert.equal(anchors, 1, tab + ' / ' + id)
    }
  }
})

test('the editor distinguishes inherited, explicitly equal, empty, manual and inactive values', async (t) => {
  const { panel, settings, route, bot } = await fixture(t)
  const sources = (active: string, patch: Partial<Prefs>) =>
    [...panel(active, patch).matchAll(/data-scope-source="([^"]+)"/g)].map(([, source]) => source)
  const inherited = { memoryInterval: undefined, memoryPromptOverride: null, relationPromptOverride: null }
  assert.equal(sources('memory', inherited).filter((s) => s === 'shared').length, 3)
  for (const memoryInterval of [settings.interval, 0]) {
    const explicit = {
      memoryInterval,
      memoryPromptOverride: settings.memoryPrompt,
      relationPromptOverride: '',
    }
    assert.ok(!sources('memory', explicit).includes('shared'))
  }
  assert.ok(sources('reading', { speakerFormat: undefined }).includes('work'))
  for (const speakerFormat of [bot.speakerFormat, ''])
    assert.ok(!sources('reading', { speakerFormat }).includes('work'))
  const inputLimit = { ...route, tokens: settings.contextSize }
  const reasoning = { ...route, provider: 'google' as const, level: 'low' as const }
  assert.equal(sources('output', {}).filter((s) => s === 'model').length, 2)
  assert.ok(!sources('output', { inputLimit, reasoning }).includes('model'))
  const stale = {
    inputLimit: { ...inputLimit, model: 'other' },
    reasoning: { ...reasoning, connectionId: 'other' },
  }
  assert.equal(sources('output', stale).filter((s) => s === 'inactive').length, 2)
})
