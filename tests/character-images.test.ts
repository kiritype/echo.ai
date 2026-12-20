import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { Bot } from '../shared/types.ts'

test('character images stay scoped while reference keys remain unique across the bot', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, ws: false, hmr: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { CharacterImages, uniqueImageKey } = await vite.ssrLoadModule('/src/shared/ui/CharacterImages.tsx')
  const images: Bot['images'] = [
    { id: '1', name: '밝은_미소', url: '/art/one.webp', characterId: 'a', description: '오랜만에 만날 때' },
    { id: '2', name: '밝은_미소_2', url: '/art/two.webp', characterId: 'b' },
    { id: '3', name: '기차역', url: '/art/three.webp' },
    { id: '4', name: '이전_표정', url: '/art/old.webp', retired: true },
    { id: '5', name: '새_표정', url: '/art/new.webp', expressionId: 'expression', characterId: 'd' },
  ]
  assert.equal(uniqueImageKey('밝은 미소.png', images), '밝은_미소_3')
  assert.equal(uniqueImageKey('기차역.jpeg', images), '기차역_2')
  assert.equal(uniqueImageKey('이전_표정.jpg', images), '이전_표정_2')
  assert.equal(uniqueImageKey('📸.webp', images), '장면')
  const long = '별'.repeat(100)
  const key = uniqueImageKey(long + '.jpg', [{ ...images[0], name: long }])
  assert.equal(key, long.slice(0, 98) + '_2')

  const render = (id: string) =>
    renderToStaticMarkup(createElement(CharacterImages, { images, person: { id, name: '하린' } }))
  assert.match(render('a'), /\{\{img::밝은_미소\}\}/)
  assert.match(render('a'), /오랜만에 만날 때/)
  assert.doesNotMatch(render('a'), /two\.webp|three\.webp/)
  assert.doesNotMatch(render('b'), /one\.webp|three\.webp/)
  assert.doesNotMatch(render('c'), /\.webp/)
  assert.match(render('d'), /고정 참조키/)
  assert.match(render('d'), /표정 제외/)
  assert.doesNotMatch(render('d'), /old\.webp/)
})
