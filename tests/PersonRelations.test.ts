import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { AppearancePerson } from '../labs/illustrations/appearance.ts'
import type { RelationEvent } from '../shared/types.ts'

test('the room people manager shows only the selected person’s relationships and history', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { PersonRelations, PersonRelationList } = await vite.ssrLoadModule(
    '/src/chat/messages/PersonRelations.tsx',
  )

  const cast: AppearancePerson = { subject: 'cast:one', name: '모래', kind: 'cast', active: false }
  const persona: AppearancePerson = { subject: 'persona:user', name: '단비', kind: 'persona', active: true }
  const npc: AppearancePerson = { subject: 'npc:alex', name: 'Alex', kind: 'npc', active: true }
  const outgoing = {
    id: '1',
    fromId: 'one',
    from: '이전 이름',
    to: '단비',
    label: '동료',
    detail: '함께 일함',
  }
  const incoming = { id: '2', from: 'ＡLEX ', to: '모래', toId: 'one', label: '친구', detail: '이웃' }
  const other = { ...outgoing, id: '3', fromId: 'two', from: '모래', label: '동명이인', detail: '다른 인물' }
  const unbound = { id: '4', from: '모래', to: '누리', label: '미확인', detail: '' }
  const room = {
    id: 'room',
    updated: 1,
    prefs: { userName: '단비', personaSource: { id: 'user' } },
    memory: { relations: [incoming, outgoing, other, unbound] },
  }
  const props = { room, person: cast, people: [cast, { ...cast, subject: 'cast:two' }, npc, persona] }
  const render = (person: AppearancePerson, events: RelationEvent[] = []) =>
    renderToStaticMarkup(createElement(PersonRelationList, { ...props, person, events }))

  await t.test('both directions use stable IDs, with the current name and graph access', () => {
    const html = renderToStaticMarkup(createElement(PersonRelations, { ...props, openGraph: () => {} }))
    assert.match(html, /전체 관계도/)
    assert.match(html, /이력을 불러오는 중/)
    assert.match(html, /모래<\/span> → <span>단비/)
    assert.match(html, /ＡLEX <\/span> → <span class="selected">모래/)
    assert.match(html, /동료.*친구/s)
    assert.doesNotMatch(html, /미확인|이전 이름|동명이인/)
  })

  await t.test('name-only identities match normalized NPCs and the current persona', () => {
    const guest = render(npc)
    assert.match(guest, /친구/)
    assert.doesNotMatch(guest, /동료|전체 관계도/)
    assert.match(render(persona), /동료/)
    assert.doesNotMatch(render({ ...persona, subject: 'persona:old' }), /동료/)
    assert.doesNotMatch(render({ ...npc, active: false }), /친구/)
    assert.doesNotMatch(render({ ...npc, name: '모래', subject: 'npc:모래' }), /미확인/)
    assert.match(render({ ...npc, name: '보라', subject: 'npc:보라' }), /아직 없습니다/)
  })

  await t.test(
    'history captures direction changes, deletions and reassignment without leaking unrelated details',
    () => {
      const event = { date: 0, note: '모델 기록', turn: 3, position: 0 }
      const history = [
        { ...event, id: 4, previous: other, current: null },
        { ...event, id: 3, previous: outgoing, current: other },
        { ...event, id: 2, previous: incoming, current: null },
        { ...event, id: 1, previous: outgoing, current: incoming },
      ]
      const html = render(cast, history)
      assert.match(html, /3건/)
      assert.match(html, /이전 이름 \(현재 모래\)/)
      assert.match(html, /관계 삭제/)
      assert.match(html, /대상 변경/)
      assert.match(html, /동료 → <b>친구/)
      assert.match(html, /<del>함께 일함<\/del>/)
      assert.doesNotMatch(html, /동명이인|다른 인물/)
      assert.match(render(npc), /관계가 생기거나 바뀌면/)
    },
  )

  await t.test('long histories expand in groups and an error leaves the current links accessible', () => {
    const events = Array.from({ length: 6 }, (_, i) => ({
      id: 6 - i,
      turn: 5 - i,
      date: 0,
      note: '수정',
      position: 0,
      previous: null,
      current: incoming,
    }))
    const html = render(npc, events)
    assert.match(html, /6건/)
    assert.match(html, /이력 더 보기/)
    assert.doesNotMatch(html, /첫 장면/)
    const failed = renderToStaticMarkup(createElement(PersonRelationList, { ...props, error: '조회 실패' }))
    assert.match(failed, /동료.*친구.*조회 실패.*다시 시도/s)
  })
})
