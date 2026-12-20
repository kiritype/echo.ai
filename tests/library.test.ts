import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import type { Card, RoomInfo } from '../shared/types.ts'
import { libraryView } from '../src/library/libraryView.ts'

const bots: Card[] = seeds.slice(0, 3).map((bot, i) => ({
  ...bot,
  favorite: i !== 1,
  title: ['새벽의 소리', '달빛', '아직 세션이 없는 작품'][i],
  tags: i ? [] : ['미스터리'],
  updated: 20 - i,
}))
const rooms: RoomInfo[] = [0, 1, 0].map((index, i) => ({
  id: 'session-' + i,
  botId: bots[index].id,
  title: ['방송국의 밤', '같은 제목', '같은 제목'][i],
  last: ['첫 번째 신호', '찻잔', '발신지를 찾아서'][i],
  updated: 30 - i,
  parentId: i === 0 ? 'session-2' : null,
  parentPosition: i === 0 ? 3 : null,
  count: 3,
}))
const library = { bots, rooms }
const all = { query: '', group: '', stars: false, studio: false }

test('selecting a cover only filters sessions and keeps works with no rooms in the gallery', () => {
  const first = libraryView(library, all)
  assert.deepEqual(first.sessions, rooms)
  assert.deepEqual(first.works, bots)
  const selected = libraryView(library, { ...all, group: bots[0].id })
  assert.deepEqual(selected.works, bots)
  assert.deepEqual(selected.sessions, [rooms[0], rooms[2]])
  assert.equal(selected.counts.get(bots[0].id), 2)
  const empty = libraryView(library, { ...all, group: bots[2].id })
  assert.equal(empty.sessions.length, 0)
  assert.equal(empty.selected?.id, bots[2].id)
  assert.deepEqual(empty.works, bots)
  assert.deepEqual(libraryView(library, { ...all, group: 'removed' }).sessions, rooms)
})

test('search keeps all sessions for a matching work and only matching sessions for room text', () => {
  for (const query of ['새벽의 소리', '  #미스터리 ', bots[0].characters[0].name]) {
    const result = libraryView(library, { ...all, query })
    assert.deepEqual(result.sessions, [rooms[0], rooms[2]])
    assert.deepEqual(result.works, [bots[0]])
  }
  const title = libraryView(library, { ...all, query: '같은 제목' })
  assert.deepEqual(title.sessions, [rooms[1], rooms[2]])
  assert.deepEqual(title.works, bots.slice(0, 2))
  const last = libraryView(library, { ...all, query: '발신지' })
  assert.deepEqual(last.sessions, [rooms[2]])
  assert.deepEqual(last.works, [bots[0]])
  assert.equal(last.counts.get(bots[0].id), 2)
  const none = libraryView(library, { ...all, query: 'no-match-12345' })
  assert.equal(none.sessions.length, 0)
  assert.equal(none.works.length, 0)
})

test('favorites apply to both lists without trapping a selection that has been unmarked', () => {
  const result = libraryView(library, { ...all, stars: true, group: bots[1].id })
  assert.deepEqual(result.works, [bots[0], bots[2]])
  assert.deepEqual(result.sessions, [rooms[0], rooms[2]])
  assert.equal(result.selected, undefined)
  assert.equal(libraryView(library, { ...all, stars: true, query: '찻잔' }).works.length, 0)
})

test('desktop and mobile share cards, selected work sessions and management actions', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Library, Details } = await vite.ssrLoadModule('/src/library/Library.tsx')
  const state = { ...library, settings: { chat: { model: 'example' } } }
  const render = (group: string, tab: string) =>
    renderToStaticMarkup(createElement(Library, { ...all, library: state, jobs: [], group, tab }))
  const works = render('', 'works')
  assert.match(works, /data-tab="works"/)
  assert.match(works, /aria-label="작품과 세션"/)
  assert.match(works, /aria-label="작품 가져오기"/)
  assert.match(works, /aria-label="작품 만들기"/)
  assert.match(works, /세션 0개/)
  assert.equal(works.match(/class="open-room"/g)?.length, 3)
  const selected = render(bots[0].id, 'rooms')
  assert.match(selected, /data-tab="rooms"/)
  assert.match(selected, /전체 보기/)
  assert.match(selected, /분기 당시 3번째 메시지/)
  assert.equal(selected.match(/class="work-card"/g)?.length, 3)
  assert.equal(selected.match(/class="open-room"/g)?.length, 2)
  assert.doesNotMatch(selected, /찻잔/)
  const details = renderToStaticMarkup(createElement(Details, { library: state, bot: bots[0] }))
  assert.match(details, /작품 내보내기/)
  assert.match(details, /작품 삭제/)
})
