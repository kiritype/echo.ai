import { defaultMessage } from '../shared/i18n.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { labDefinitions, roomLabs } from '../labs/registry.ts'
import { Store } from '../server/storage/store.ts'
import { seeds } from '../server/storage/seeds.ts'
import { characterLabels } from '../shared/characters/characterNames.ts'

test('the labs form groups every registered switch and labels its state and description', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { LabsPanel } = await vite.ssrLoadModule('/src/settings/labs/LabsPanel.tsx')
  const render = (draft: object) => renderToStaticMarkup(createElement(LabsPanel, { draft }))
  const html = render({})
  assert.equal(html.match(/role="switch"/g)?.length, labDefinitions.length)
  assert.equal(html.match(/<h2>/g)?.length, new Set(labDefinitions.map((lab) => lab.category)).size)
  for (const { name, category, id, defaultEnabled } of labDefinitions) {
    const input = 'lab-' + id
    assert.ok(html.includes('<h2>' + defaultMessage(category) + '</h2>'))
    assert.ok(html.includes('<label for="' + input + '">' + defaultMessage(name) + '</label>'))
    assert.ok(html.includes('aria-describedby="' + input + '-hint"'))
    assert.ok(html.includes('id="' + input + '-hint"'))
    const checked = (page: string) => {
      const field = page.match(/<input [^>]+>/g)?.find((tag) => tag.includes('id="' + input + '"'))
      assert.ok(field)
      return field.includes('checked=')
    }
    assert.equal(checked(html), defaultEnabled)
    assert.equal(checked(render({ labs: { [id]: !defaultEnabled } })), !defaultEnabled)
  }
})

test('room settings show only the experiments with a room override', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SessionPanel } = await vite.ssrLoadModule('/src/chat/session/SessionPanel.tsx')
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = seeds[0]
  store.saveBot(bot)
  const room = store.start(bot)
  const html = renderToStaticMarkup(
    createElement(SessionPanel, { room, bot, active: 'general', settings: store.settings }),
  )
  assert.equal(html.includes('전체 설정 따르기'), roomLabs.length > 0)
  for (const { name, scope } of labDefinitions)
    assert.equal(html.includes(defaultMessage(name)), scope === 'room')
})

test('draft switches do not leak into the saved cast, including when loading legacy settings', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { LabProvider } = await vite.ssrLoadModule('/src/settings/labs/LabContext.tsx')
  const { LabsPanel } = await vite.ssrLoadModule('/src/settings/labs/LabsPanel.tsx')
  const { RoomCast } = await vite.ssrLoadModule('/src/chat/session/RoomCast.tsx')
  const characters = ['first', 'second'].map((id) => ({ id, name: '나래', avatar: '' }))
  const render = (settings: object, enabled: boolean) =>
    renderToStaticMarkup(
      createElement(
        LabProvider,
        { settings },
        createElement(LabsPanel, { draft: { labs: { namesakes: enabled } } }),
        createElement(RoomCast, { characters }),
      ),
    )
  const draftOn = render({ labs: { namesakes: false }, distinguishNamesakes: true }, true)
  const draftOff = render({ distinguishNamesakes: true }, false)
  assert.match(draftOn, /켜짐/)
  assert.match(draftOff, /꺼짐 · 기본값/)
  for (const label of characterLabels(characters).values()) {
    assert.ok(!draftOn.includes(label))
    assert.ok(draftOff.includes(label))
    assert.ok(render({ labs: { namesakes: true } }, true).includes(label))
  }
  assert.doesNotMatch(renderToStaticMarkup(createElement(RoomCast, { characters })), /나래 \[/)
})
