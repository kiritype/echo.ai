import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { activationKeywords, newActivation, type Character } from '../shared/types.ts'
import { blank } from '../src/shared/works.ts'
import type { KeySettings } from '../src/shared/ui/ActivationKeys.tsx'

test('name chips merge and remove normalized duplicates while literal names survive renames', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { ActivationKeys, removeActivationKey } = await vite.ssrLoadModule('/src/shared/ui/ActivationKeys.tsx')
  const render = (name: string, keys: KeySettings) =>
    renderToStaticMarkup(createElement(ActivationKeys, { name, ...keys, change: () => {} }))
  const legacy = { keywords: ['ＡＮＮ', ' ann ', '항해사'] }
  const merged = render('Ann', legacy)
  assert.equal(merged.match(/<bdi>/g)?.length, 2)
  assert.match(merged, /Ann 수정/)
  assert.match(merged, /Ann 삭제/)
  assert.match(merged, /이름 \+ 직접 입력/)
  assert.deepEqual(activationKeywords({ name: '별', ...legacy }), ['별', 'ＡＮＮ', '항해사'])
  const custom = removeActivationKey('Ann', legacy, 'Ann')
  assert.deepEqual(custom, { includeName: false, keywords: ['항해사'] })
  assert.match(render('별', custom), /이름 다시 넣기/)
  assert.doesNotMatch(render('별', custom), /별 수정|Ann 삭제/)
  const empty = removeActivationKey('별', custom, '항해사')
  assert.match(render('별', empty), /호출 키워드가 없어/)
  assert.doesNotMatch(render('별', empty), /<bdi>/)
  assert.match(render('별', { ...empty, includeName: true }), /별 수정/)
  assert.match(render('별', { ...empty, keywords: ['별'] }), /이름 다시 넣기/)
  assert.doesNotMatch(render('별', { ...empty, keywords: ['별'] }), /activation-name/)
  assert.match(render('별', { ...empty, keywords: ['가'.repeat(101)] }), /role="alert"/)
})

test('work editor offers automatic name and search limits only for keyword-based profiles', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { CharacterEditor } = await vite.ssrLoadModule('/src/editor/characters/CharacterEditor.tsx')
  const person: Character = { id: 'demo', name: '소라', avatar: '', description: '', ...newActivation() }
  const render = (patch: Partial<Character>, linked = false) =>
    renderToStaticMarkup(
      createElement(CharacterEditor, {
        bot: {
          ...blank(),
          characters: [{ ...person, ...patch }],
          lore: linked ? [{ title: '안내', enabled: true, characterId: person.id }] : [],
        },
        selected: person.id,
        labels: new Map([[person.id, person.name]]),
        query: '',
        gallery: false,
      }),
    )
  const html = render({})
  assert.match(html, /소라 삭제/)
  assert.match(html, /최근 대화 탐색 범위 · 3턴/)
  assert.match(render({ includeName: false }), /호출 키워드가 없어/)
  assert.doesNotMatch(render({ always: true }), /소라 삭제/)
  assert.doesNotMatch(render({ enabled: false }), /소라 삭제/)
  const linked = render({}, true)
  assert.match(linked, /로어북의 활성화 조건을 따릅니다/)
  assert.doesNotMatch(linked, /소라 삭제/)
})
