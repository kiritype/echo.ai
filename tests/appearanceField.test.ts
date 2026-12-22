import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { appearanceTagLimit } from '../labs/illustrations/appearance.ts'
import { appearanceError, appearanceText, splitAppearance } from '../src/chat/messages/appearanceTags.ts'

test('appearance tags normalize manual separators, keeping original spelling and weighted expressions', () => {
  assert.equal(
    appearanceText('   silver hair \n SILVER HAIR ，green eyes; freckles ,'),
    'silver hair, green eyes, freckles',
  )
  const phrase = 'shoulder length hair with golden tips'
  assert.equal(appearanceText(phrase), phrase)
  const tags = ['(silver hair, [green eyes, freckles]:1.2)', 'star\\, moon', 'gold hairpins']
  assert.deepEqual(splitAppearance(tags.join(', ')).tags, tags)
  assert.equal(appearanceText(tags.join(', ')), tags.join(', '))
})

test('the last tag is ready to save before pressing Enter and a comma inside a weight stays editable', () => {
  const value = 'silver hair,(green eyes, freckles:1.1)'
  assert.deepEqual(splitAppearance(value, true), {
    tags: ['silver hair'],
    pending: '(green eyes, freckles:1.1)',
  })
  const saved = appearanceText(value)
  assert.equal(saved, 'silver hair, (green eyes, freckles:1.1)')
  assert.deepEqual(splitAppearance(value + ',', true), splitAppearance(saved))
  assert.deepEqual(splitAppearance('silver hair,blue eyes,silver hair', true), {
    tags: ['silver hair', 'blue eyes'],
    pending: 'silver hair',
  })
  assert.equal(appearanceText('silver hair,blue eyes,silver hair'), 'silver hair, blue eyes')
})

test('the limit applies to the final appearance and unsafe or empty values cannot be saved', () => {
  const full = '가'.repeat(appearanceTagLimit)
  assert.equal(appearanceError('  ' + full + ', ' + full), '')
  assert.match(appearanceError(full + '나'), /240/)
  assert.match(appearanceError('a,'.repeat(10) + full), /240/)
  for (const raw of [
    '',
    ' , ; ',
    '!!!',
    '<Status name="red" />',
    '{{user}}',
    'HTTPS://example.invalid',
    'a\u0000b',
  ])
    assert.ok(appearanceError(raw))
})

test('the appearance field exposes editable tags and the full prompt as alternative controls', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { AppearanceField } = await vite.ssrLoadModule('/src/chat/messages/AppearanceField.tsx')
  const render = (mode: string, value: string, disabled = false) =>
    renderToStaticMarkup(createElement(AppearanceField, { mode, value, disabled }))
  const value = 'silver hair, (green eyes, freckles:1.1)'
  const chips = render('tags', value)
  assert.match(chips, /aria-label="silver hair 삭제"/)
  assert.match(chips, /aria-label="\(green eyes, freckles:1.1\) 삭제"/)
  assert.match(chips, /aria-label="새 외형 태그"/)
  assert.doesNotMatch(chips, /textarea/)
  const text = render('text', value, true)
  assert.match(text, /<textarea [^>]*disabled/)
  assert.ok(text.includes(value))
  assert.doesNotMatch(text, /새 외형 태그/)
  const invalid = render('tags', '<img src="test">')
  assert.match(invalid, /role="alert"/)
  assert.doesNotMatch(invalid, /<img/)
})
