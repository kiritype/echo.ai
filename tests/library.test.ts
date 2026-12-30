import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { Card, RoomInfo } from '../shared/types.ts'
import { libraryView } from '../src/library/libraryView.ts'
import { lastPreview } from '../shared/chat/preview.ts'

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

test('preview keeps prose after code and nested image instructions before taking a safe prefix', () => {
  for (const fence of ['```', '~~~~']) {
    const code = fence + 'js\r\n' + 'x'.repeat(400) + '\r\n' + fence
    assert.equal(lastPreview('도입\r\n' + code + '\r\n**결말**'), '도입 결말')
    assert.equal(lastPreview('도입\n' + fence + 'txt\n숨김'), '도입')
  }
  assert.equal(
    lastPreview('{{img::{{char}}_{{user}}}} [달빛](https://example.org/' + 'x'.repeat(400) + ')'),
    '달빛',
  )
  assert.equal(lastPreview('가'.repeat(159) + '🌟'), '가'.repeat(159))
})

test('home previews preserve literal names in a regular message and in a saved opening', () => {
  const title = '**별**_도서관'
  const userName = '<Status /> {{char}}'
  const expected = userName + ' · ' + title
  assert.equal(lastPreview('{{user}} · {{CHAR}}', { title, userName }), expected)
  assert.equal(
    lastPreview(expected, { title: '바뀐 제목' }, [
      [0, userName.length],
      [userName.length + 3, expected.length],
    ]),
    expected,
  )
})

test('a compact library searches the cast and cleaned preview without sending work bodies', (t) => {
  const db = new Store(':memory:')
  t.after(() => db.db.close())
  for (const bot of bots) db.saveBot({ ...bot, prompt: '별'.repeat(50000) })
  const room = db.start(db.bot(bots[0].id))
  db.replaceAfter(room.id, room.count, [
    { role: 'user', content: '질문' },
    { role: 'assistant', content: '![그림](https://example.org/' + 'x'.repeat(300) + ') **달맞이꽃**' },
  ])
  const compact = db.library(true)
  assert.ok(JSON.stringify(compact).length < JSON.stringify(db.library()).length / 5)
  assert.equal(compact.rooms[0].last, '달맞이꽃')
  for (const query of ['달맞이꽃', bots[0].characters[0].name, '#미스터리'])
    assert.equal(libraryView(compact, { ...all, query }).sessions[0].id, room.id)
  assert.equal(
    compact.bots.some((b) => 'prompt' in b || 'lore' in b),
    false,
  )
  const original = db.workCard(room.botId)
  assert.equal(original.prompt.length, 50000)
  db.favorite(original.id)
  assert.notEqual(db.library(true).bots.find((b) => b.id === original.id)?.favorite, original.favorite)
  db.saveBot({ ...original, title: '새 제목' })
  assert.equal(db.library(true).bots.find((b) => b.id === original.id)?.title, '새 제목')
  db.replaceAfter(room.id, room.count + 1, [{ role: 'assistant', content: '{{user}} {{char}}' }])
  assert.equal(db.library(true).rooms[0].last, room.prefs.userName + ' 새 제목')
  db.saveBot({ ...original, title: '둘째 제목' })
  assert.equal(db.library(true).rooms[0].last, room.prefs.userName + ' 둘째 제목')
  assert.equal(db.room(room.id).messages.at(-1)?.content, '{{user}} {{char}}')
  assert.deepEqual(structuredClone(db.libraryVersions(room.id)), {
    bots: [{ id: original.id, updated: db.workCard(original.id).updated }],
    rooms: [{ id: room.id, botId: original.id, updated: db.recentRoom(room.id).updated }],
  })
})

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
  assert.equal(works.match(/<a href="\/#chat\/session-\d" class="route-link open-room"/g)?.length, 3)
  const selected = render(bots[0].id, 'rooms')
  assert.match(selected, /data-tab="rooms"/)
  assert.match(selected, /전체 보기/)
  assert.match(selected, /분기 당시 3번째 메시지/)
  assert.equal(selected.match(/class="work-card"/g)?.length, 3)
  assert.equal(selected.match(/<a href="\/#chat\/session-\d" class="route-link open-room"/g)?.length, 2)
  assert.doesNotMatch(selected, /찻잔/)
  const details = renderToStaticMarkup(createElement(Details, { library: state, bot: bots[0] }))
  assert.equal(details.match(/<a href="\/#chat\/session-\d" class="route-link recent"/g)?.length, 2)
  assert.match(details, /작품 내보내기/)
  assert.match(details, /작품 삭제/)
})

test('the library distinguishes an opening, a turn and the chosen version without guessing old branches', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { Library } = await vite.ssrLoadModule('/src/library/Library.tsx')
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const points = [undefined, { turn: 0 }, { turn: 2 }, { turn: 2, ordinal: 1, total: 3 }]
  const state = {
    ...library,
    settings: { chat: { model: 'example' } },
    rooms: points.map((branchPoint, index) => ({ ...rooms[0], id: String(index), branchPoint })),
  }
  for (const [lang, expected] of [
    ['en', 'Turn 2 · Reply 1/3'],
    ['ja', '2ターン目 · 返答 1/3'],
    ['ko', '2턴 · 답변 1/3'],
  ]) {
    setPreference(lang)
    const html = renderToStaticMarkup(
      createElement(Library, { ...all, library: state, jobs: [], tab: 'rooms' }),
    )
    assert.ok(html.includes(expected))
    if (lang === 'ko') {
      assert.match(html, /분기 당시 3번째 메시지/)
      assert.match(html, /첫 장면에서 분기/)
      assert.match(html, /2턴에서 분기/)
    }
  }
})

test('new chats lock the chosen work only on a work entry point and the inline persona is independent', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { StartRoom } = await vite.ssrLoadModule('/src/library/StartRoom.tsx')
  const { NewChatPersona } = await vite.ssrLoadModule('/src/vault/personas/NewChatPersona.tsx')
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const same = bots.map((bot) => ({ ...bot, title: '같은 이름' }))
  const render = (props: object) =>
    renderToStaticMarkup(
      createElement(StartRoom, {
        library: { bots: same, settings: {} },
        initial: bots[1].id,
        ...props,
      }),
    )
  assert.doesNotMatch(render({ fixed: true }), /<select/)
  assert.match(render({ fixed: true, initial: 'deleted' }), /role="alert"/)
  for (const source of [undefined, { kind: 'persona', id: 'profile' }, { kind: 'note', id: 'note' }]) {
    const markup = render({ source })
    assert.equal(markup.match(/<option /g)?.length, same.length)
    assert.match(markup, new RegExp('value="' + bots[1].id + '" selected'))
  }
  for (const language of ['en', 'ja', 'ko']) {
    setPreference(language)
    const form = (title?: string) =>
      renderToStaticMarkup(createElement(NewChatPersona, { draft: { userName: 'Test', title, content: '' } }))
    assert.equal(form().match(/value="Test"/g)?.length, 2)
    assert.match(form('Example'), /value="Example"/)
    assert.match(form('  '), /type="submit"[^>]*disabled/)
    assert.doesNotMatch(form(), /undefined/)
    if (language !== 'ko') assert.doesNotMatch(form(), /[가-힣]/)
  }
})
