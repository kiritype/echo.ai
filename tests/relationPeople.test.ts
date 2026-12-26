import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { characterLabels, relationPair, sameEndpoint } from '../shared/characters/characterNames.ts'
import { workTitleParticipant } from '../shared/characters/people.ts'
import {
  cleanRelation,
  nextRelation,
  relationPeople,
  reverseRelation,
} from '../src/chat/memory/relationPeople.ts'

const twins = [
  { id: 'first', name: '서하', avatar: '/art/left.webp' },
  { id: 'second', name: '서하', avatar: '/art/right.webp' },
]
const edge = {
  id: 'rel',
  from: '서하',
  fromId: 'first',
  to: '서하',
  toId: 'second',
  label: '친구',
  detail: '',
}

test('room title suggestions follow the room choice and never replace a named character ID', () => {
  const guest = { ...twins[0], portable: true }
  const suggestions = (title: string, people: typeof twins, useWorkTitle?: boolean) =>
    relationPeople(people, '나', [], workTitleParticipant(title, { useWorkTitle }, people))
  assert.deepEqual(suggestions('별빛 시뮬레이터', [guest]).suggestions, ['서하'])
  assert.deepEqual(suggestions('하늘', [guest]).suggestions, ['서하', '하늘'])
  assert.deepEqual(suggestions('하늘', [guest], false).suggestions, ['서하'])
  assert.deepEqual(suggestions('하늘', [twins[0]]).suggestions, ['서하'])
  assert.deepEqual(suggestions('하늘', [twins[0]], true).suggestions, ['서하', '하늘'])
  const named = suggestions('서하', [guest], true)
  assert.deepEqual(named.suggestions, ['서하'])
  assert.equal(named.select('to', '서하').toId, guest.id)
})

test('relation suggestions keep duplicate names distinct, including direction changes', () => {
  const people = relationPeople(twins, '나', [])
  const [left, right] = people.suggestions
  assert.notEqual(left, right)
  assert.equal(people.unresolved(' 서하 ', undefined), true)
  assert.equal(people.unresolved('서하', 'first'), false)
  assert.deepEqual(people.select('from', left), { from: '서하', fromId: 'first' })
  assert.deepEqual(people.select('to', right), { to: '서하', toId: 'second' })
  assert.deepEqual(people.select('to', '가게 주인'), { to: '가게 주인', toId: undefined })
  const reverse = reverseRelation(edge)
  assert.equal(reverse.fromId, edge.toId)
  assert.equal(reverse.toId, edge.fromId)
  assert.equal(sameEndpoint(edge), false)
  assert.equal(sameEndpoint({ ...edge, toId: 'first' }), true)
  assert.notEqual(relationPair(reverse), relationPair(edge))
  const first = { ...edge, from: '나', fromId: undefined, toId: 'first' }
  assert.deepEqual(nextRelation('나', people, [first]), { from: '나', to: '서하', toId: 'second' })
})

test('past and disabled people can be distinguished without suggesting them for new links', () => {
  const past = relationPeople([twins[0]], '나', [edge])
  assert.notEqual(past.historical('서하', 'first'), past.historical('서하', 'second'))
  assert.deepEqual(past.suggestions, [past.display('서하', 'first')])
  const changed = relationPeople([twins[0], { ...twins[1], name: '가람', enabled: false }], '나', [edge])
  assert.deepEqual(changed.suggestions, ['서하'])
  assert.equal(changed.display('서하', 'second'), '가람')
  assert.match(changed.historical('서하', 'second'), /서하.*가람/)
  assert.equal(changed.display('별칭'), '별칭')
})

test('a persona with the same name as a cast member remains a distinct manual choice', () => {
  const people = relationPeople([twins[0]], '서하', [])
  assert.equal(people.unresolved('서하'), false)
  assert.deepEqual(people.select('from', '서하'), { from: '서하', fromId: undefined })
  assert.deepEqual(nextRelation('서하', people, []), { from: '서하', to: '서하', toId: 'first' })
  const empty = relationPeople([], '나', [], '이야기')
  assert.deepEqual(nextRelation('나', empty, []), { from: '나', to: '이야기', toId: undefined })
})

test('a legacy name remains unbound on display, restore and save until the cast member is selected', () => {
  const old = { id: 'old', from: '나', to: '서하', label: '동료', detail: '' }
  const people = relationPeople([twins[0]], '나', [old])
  assert.equal(people.historical(old.to), '서하 (미연결)')
  assert.equal(people.canLink(old.to), true)
  assert.equal(relationPeople(twins, '나', [old]).canLink(old.to), false)
  assert.equal(people.display(old.to, 'first'), '서하')
  const saved = cleanRelation({ ...old, detail: ' 변경 ' })
  assert.deepEqual(saved, { ...old, detail: '변경' })
  assert.equal(reverseRelation(saved).fromId, undefined)
  const chosen = cleanRelation({ ...saved, ...people.select('to', people.suggestions[0]) })
  assert.equal(chosen.toId, 'first')
  assert.notEqual(relationPair(saved), relationPair(chosen))
})

test('the relation panel renders each ID with its portrait and disambiguated name', async (t) => {
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { MemoryPanel } = await vite.ssrLoadModule('/src/chat/memory/MemoryPanel.tsx')
  const render = (characters: typeof twins, relations: object[], distinguishNamesakes = true) =>
    renderToStaticMarkup(
      createElement(MemoryPanel, {
        relationsOnly: true,
        room: {
          prefs: { userName: '나' },
          memory: { facts: [], summary: '', relations },
          processed: 0,
          messages: [],
        },
        settings: { chat: {}, labs: { namesakes: distinguishNamesakes } },
        bot: { characters },
      }),
    )
  const legacy = render([twins[0]], [{ id: 'old', from: '나', to: '서하', label: '동료', detail: '' }])
  assert.ok(legacy.includes('서하 (미연결)'))
  assert.ok(!legacy.includes(twins[0].avatar))
  const html = render(twins, [edge])
  const plain = render(twins, [edge], false)
  const labels = characterLabels(twins, '나')
  for (const { id, avatar } of twins) {
    const label = labels.get(id)!
    assert.ok(!plain.includes(label))
    assert.ok(plain.includes(avatar))
    assert.ok(html.includes(`<option value="${label}"`))
    assert.ok(html.includes(`src="${avatar}" alt=""/><strong>${label}</strong>`))
  }
})
