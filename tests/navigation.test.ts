import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('main navigation and compatibility with earlier settings bookmarks', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Navigation, resolveHash, isResource } = await vite.ssrLoadModule('/src/app/Navigation.tsx')
  const items = {
    actors: '캐릭터',
    gallery: '이미지',
    personas: '페르소나',
    notes: '유저노트',
  }
  const render = (page: string, returning = false) =>
    renderToStaticMarkup(
      createElement(Navigation, {
        page,
        returning,
        conversation: returning ? 'chat/room' : 'home',
      }),
    ).replace(/<svg.*?<\/svg>/g, '')

  await t.test('desktop and compact navigation share the same four resources and current item', () => {
    const html = render('home')
    assert.deepEqual(
      Array.from(html.matchAll(/<a href="\/#(\w+)"[^>]*>([^<]+)<\/a>/g), (m) => [m[1], m[2]]),
      [['home', '대화'], ...Object.entries(items), ...Object.entries(items)],
    )
    assert.match(html, /aria-label="보관함"/)
    assert.match(render('chat'), /aria-current="page"[^>]*>대화<\/a>/)
    for (const [id, label] of Object.entries(items)) {
      assert.equal(isResource(id), true)
      const active = render(id, true)
      assert.ok(active.includes('aria-current="page">' + label + '</a>'))
      assert.match(active, /href="\/#chat\/room"/)
      assert.match(active, /채팅으로 돌아가기/)
    }
  })
  await t.test('old links resolve without making duplicate settings tabs or creating a room', () => {
    for (const id of Object.keys(items)) {
      assert.deepEqual(resolveHash('#settings/' + id), { path: id })
      assert.deepEqual(resolveHash('#' + id), { path: id })
    }
    for (const dialog of ['jobs', 'preview']) {
      assert.deepEqual(resolveHash('#settings/' + dialog), {
        path: 'home',
        dialog,
      })
    }
    for (const id of ['models', 'connections/lmstudio', 'prompts', 'program', 'security', 'labs']) {
      assert.deepEqual(resolveHash('#settings/' + id), {
        path: 'settings/' + id,
      })
    }
    for (const hash of ['#settings', '#settings/toString', '#settings/invalid']) {
      assert.deepEqual(resolveHash(hash), { path: 'settings/models' })
    }
    assert.deepEqual(resolveHash(''), { path: 'home' })
    assert.deepEqual(resolveHash('#edit/test/cast'), {
      path: 'edit/test/cast',
    })
    assert.deepEqual(resolveHash('#chat/room'), { path: 'chat/room' })
  })
})
