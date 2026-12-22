import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { defaultRecall, maxOnceTurns, type Turn, type TurnChunk } from '../shared/types.ts'

const messages: Turn[] = [
  { role: 'assistant', content: '첫 장면' },
  { role: 'user', content: '창고에서 황동 열쇠를 찾아줘' },
  { role: 'assistant', content: 'ＡＢＣ 부두의 선원에게 맡겼어요.' },
  { role: 'user', content: '항해 일지를 보여 줘.' },
  { role: 'assistant', content: '<img src="https://example.invalid/image.png">' },
  { role: 'user', content: '미완료 입력' },
]
const room = {
  messages,
  messageIds: ['opening', 'u1', 'a1', 'u2', 'a2', 'u3'],
  turnRecall: { a1: 'pin', a2: 'exclude' } as const,
  prefs: { historyTurns: 1, recall: defaultRecall },
  memory: { facts: [], relations: [], summary: '' },
  processed: 0,
}
const callbacks = {
  onTurnRecall: async () => {},
  onJump: () => {},
  onOnce: () => {},
}
const chunks: TurnChunk[] = [
  {
    turn: 1,
    summary: '항구에서 특이한 자물쇠를 발견했다.',
    source: 'local',
    characters: [],
    keywords: ['항구'],
    factIds: [],
    relations: [],
  },
  {
    turn: 2,
    summary: '지도에 비밀 항로가 그려져 있다. <img src=x>',
    source: 'model',
    characters: ['선장', '서기'],
    keywords: ['범선', '출발일'],
    factIds: ['missing', 'journey', 'former'],
    relations: [{ from: '선장', to: '서기', label: '협력', detail: '서로 신뢰하기 시작했다.' }],
  },
]
const withChunks = {
  ...room,
  chunks,
  memory: {
    ...room.memory,
    summary: '예전 누적 기록',
    facts: [
      { id: 'journey', content: '내일 아침에 출항한다.', pinned: false, keywords: [] },
      { id: 'former', content: '대기 중', pinned: false, keywords: [], validUntil: 2 },
    ],
  },
}

test('room search and memory panel', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { indexMessages, indexTurns, searchTurns, TurnSearch, TurnExcerpt, MessageExcerpt } =
    await vite.ssrLoadModule('/src/chat/messages/TurnSearch.tsx')
  const { MemoryPanel } = await vite.ssrLoadModule('/src/chat/memory/MemoryPanel.tsx')
  const index = indexTurns(messages)
  const search = (query: string, filter = 'all') =>
    searchTurns(index, room.turnRecall, room.messageIds, ['a2'], query, filter)

  await t.test('bubble names and raw placeholders share a hit and use the matching excerpt', () => {
    const source = [
      { role: 'assistant', content: '첫 장면 {{user}}' },
      { role: 'user', content: '{{user}}과 {{CHAR}}의 하린' },
      { role: 'assistant', content: '{{char}}에서' },
      { role: 'user', content: '`{{user}}`' },
      { role: 'assistant', content: '<Card name="{{char}}" />' },
    ]
    const indexed = indexMessages(source, '하린', '푸른별관', [[5, 13]])
    assert.equal(indexed[0].displayed, source[0].content)
    assert.equal(indexed[1].displayed, '하린과 푸른별관의 하린')
    assert.equal(indexed[2].displayed, '푸른별관에서')
    assert.equal(indexed[3].displayed, source[3].content)
    assert.equal(indexed[4].displayed, source[4].content)
    const pairs = indexTurns(indexed)
    const find = (q: string) => searchTurns(pairs, {}, room.messageIds, [], q, 'all')
    assert.equal(find('하린').counts.all, 1)
    assert.equal(find('푸른별관').counts.all, 1)
    assert.equal(find('{{char}}').counts.all, 2)
    assert.equal(find('{{user}}').counts.all, 2)
    assert.equal(find('푸른별관 {{user}}').counts.all, 1)
    const excerpt = (query: string) =>
      renderToStaticMarkup(createElement(MessageExcerpt, { message: indexed[1], terms: find(query).terms }))
    assert.match(excerpt('푸른별관'), /<mark>푸른별관<\/mark>/)
    assert.match(excerpt('{{char}}'), /<mark>{{CHAR}}<\/mark>/)
    assert.match(excerpt('푸른별관 {{user}}'), /<mark>푸른별관<\/mark>.*<mark>{{user}}<\/mark>/)
    assert.equal(source[1].content, '{{user}}과 {{CHAR}}의 하린')
  })

  await t.test('query across both sides, match Korean substrings and return the exact input index', () => {
    assert.deepEqual(search('  열쇠  abc   부두 ').results, [
      { turn: 1, inputIndex: 1, id: 'a1', rule: 'pin', once: false },
    ])
    assert.equal(search('항해 선원').results.length, 0)
    assert.equal(search('첫 장면').results.length, 0)
    assert.equal(search('미완료').results.length, 0)
    assert.equal(search('＃２').results[0].inputIndex, 3)
    assert.equal(search('1 턴').results[0].id, 'a1')
    assert.equal(search('#3').results.length, 0)
    assert.equal(search('2').results[0].turn, 2)
    assert.equal(search('').results[0].turn, 2)
  })

  await t.test('excluded turns stay searchable and can have a one-off override', () => {
    assert.deepEqual(search('').counts, { all: 2, pin: 1, exclude: 1, once: 1 })
    assert.equal(search('', 'pin').results[0].id, 'a1')
    assert.equal(search('일지', 'exclude').results[0].id, 'a2')
    assert.equal(search('일지', 'once').results[0].id, 'a2')
    assert.equal(search('일지', 'pin').results.length, 0)
    assert.equal(searchTurns(index, {}, room.messageIds, [], '', 'pin').results.length, 0)
  })

  await t.test(
    'chunk fields and the transcript are searched together without combining unrelated turns',
    () => {
      const combined = indexTurns(messages, chunks, withChunks.memory.facts)
      const lookup = (query: string) => searchTurns(combined, {}, room.messageIds, [], query, 'all').results
      assert.equal(lookup('항해 비밀 범선 선장 출항 신뢰')[0].inputIndex, 3)
      assert.equal(lookup('항해 비밀 범선 선장 출항 신뢰')[0].expand, true)
      assert.equal(lookup('항해')[0].expand, false)
      assert.equal(lookup('항구 출항').length, 0)
      assert.equal(lookup('missing').length, 0)
      const html = renderToStaticMarkup(createElement(TurnSearch, { room: withChunks, ...callbacks }))
      assert.equal(html.match(/class="turn-chunk"/g)?.length, 2)
      assert.match(html, /원문 발췌/)
      assert.match(html, /모델 요약/)
      assert.match(html, /범선 · 출발일/)
      assert.match(html, /선장 · 서기/)
      assert.match(html, /내일 아침에 출항한다/)
      assert.match(html, /대기 중 \(종료\)/)
      assert.match(html, /선장 → 서기 · 협력 · 서로 신뢰하기 시작했다/)
      assert.doesNotMatch(html, /<img|예전 누적 기록/)
    },
  )

  await t.test('summary tab separates the latest turn preview from retained, editable room text', () => {
    const html = renderToStaticMarkup(
      createElement(MemoryPanel, {
        ...callbacks,
        room: withChunks,
        bot: { characters: [], title: '작품' },
        settings: { userName: '나', interval: 1, chat: { provider: 'openrouter', model: 'test' } },
      }),
    )
    assert.match(html, /2턴 모델 요약/)
    assert.match(html, /청크 2개 보기/)
    assert.match(html, /공통 메모<textarea[^>]*>예전 누적 기록<\/textarea>/)
    assert.doesNotMatch(html, /<img/)
  })

  await t.test('excerpt finds deep literal matches and renders untrusted text without loading images', () => {
    const content = '멀리 '.repeat(180) + '열쇠를 <img src=x> [a*]'
    const html = renderToStaticMarkup(createElement(TurnExcerpt, { content, terms: ['열쇠', '[a*]'] }))
    assert.match(html, /….*<mark>열쇠<\/mark>를/)
    assert.match(html, /<mark>\[a\*\]<\/mark>/)
    assert.match(html, /&lt;img/)
    assert.doesNotMatch(html, /<img/)
    assert.ok(html.length < 180)
  })

  await t.test('the top search owns turn filters, without a second memory tab', () => {
    const panel = (relationsOnly: boolean) =>
      renderToStaticMarkup(
        createElement(MemoryPanel, {
          ...callbacks,
          room,
          onSearch: () => {},
          relationsOnly,
          onceIds: ['a2'],
          bot: { characters: [], title: '작품' },
          settings: { userName: '나', interval: 1, chat: { provider: 'openrouter', model: 'test' } },
        }),
      )
    assert.doesNotMatch(panel(false), /대화 검색<\/button>|turn-query/)
    const compact = renderToStaticMarkup(createElement(TurnSearch, { room, start: 'find', ...callbacks }))
    assert.match(compact, /대화와 기억 검색/)
    assert.match(compact, /검색 결과 목록/)
    assert.doesNotMatch(compact, /turn-match/)
    const html = renderToStaticMarkup(
      createElement(TurnSearch, { room, external: true, onceIds: ['a2'], ...callbacks }),
    )
    assert.match(html, /외부 모델에 전송/)
    assert.match(html, /원문 이동/)
    assert.match(html, /검색 제외는 청크 전문과 자동 검색에 적용/)
    assert.match(html, /이번 응답에만 포함하고 이후에는 다시 제외합니다/)
    assert.match(html, /해당 턴의 ‘이번 응답만’ 선택이 해제됩니다/)
    assert.doesNotMatch(html, /<img|기억 저장|첫 장면|미완료 입력/)
    assert.equal(html.match(/<article/g)?.length, 2)
    assert.equal(html.match(/<button aria-pressed="true"/g)?.length, 4)
    assert.doesNotMatch(panel(true), /대화 검색/)
  })

  await t.test('menu resolves both sides of each pair and restricts deletion to the latest', async () => {
    const { TurnMenu } = await vite.ssrLoadModule('/src/chat/messages/TurnMenu.tsx')
    const menu = (index: number, options = {}) =>
      renderToStaticMarkup(
        createElement(TurnMenu, {
          room: { ...room, messages: messages.slice(0, 5) },
          anchor: { index, left: 0, top: 0, bottom: 0 },
          onceIds: [],
          ...options,
        }),
      )
    assert.doesNotMatch(menu(0), /기억 고정|이번 응답만|마지막 입력과 답변 삭제/)
    assert.match(menu(4), /기억 고정/)
    assert.match(menu(4), /여기서 분기/)
    for (const i of [1, 2]) {
      assert.match(menu(i), /기억 고정 해제/)
      assert.doesNotMatch(menu(i), /마지막 입력과 답변 삭제/)
    }
    assert.doesNotMatch(menu(1), /여기서 분기/)
    assert.match(menu(2), /여기서 분기/)
    for (const i of [3, 4]) {
      assert.match(menu(i), /메시지 수정/)
      assert.match(menu(i), /검색 제외 해제/)
      assert.match(menu(i), /마지막 입력과 답변 삭제/)
      assert.match(menu(i, { external: true }), /답변 원문을 외부로 전송/)
      assert.match(menu(i, { onceIds: ['a2'] }), /이번 응답 선택 해제/)
    }
  })

  await t.test('disabled search, draft protection, once limit, empty transcript and pagination', () => {
    const render = (props: object) =>
      renderToStaticMarkup(createElement(TurnSearch, { room, ...callbacks, ...props }))
    const off = render({ room: { ...room, turnRecall: {}, prefs: { historyTurns: 0 } } })
    assert.match(off, /최근 원문을 1턴 이상/)
    assert.equal(off.match(/<button aria-pressed="false" disabled/g)?.length, 2)
    assert.match(off, /고정한 원문은 계속 전송됩니다/)
    const manual = render({
      room: {
        ...withChunks,
        turnRecall: {},
        prefs: { historyTurns: 1, recall: { ...defaultRecall, enabled: false } },
      },
    })
    assert.doesNotMatch(manual, /<button[^>]*disabled|→ 자동 검색/)
    const draft = render({ disabled: true })
    assert.equal(draft.match(/<button[^>]*disabled/g)?.length, 8)
    const full = render({ onceIds: Array.from({ length: maxOnceTurns }, (_, i) => String(i)) })
    assert.ok(full.includes(`최대 ${maxOnceTurns}턴까지`))
    assert.match(render({ room: { ...room, messages: messages.slice(0, 2) } }), /한 쌍으로 저장/)
    const many = render({
      room: { ...room, messages: Array(7).fill(messages.slice(1, 3)).flat(), messageIds: [] },
    })
    assert.match(many, /다음 페이지/)
    assert.equal(many.match(/<article/g)?.length, 6)
    assert.match(many, /7턴/)
    assert.doesNotMatch(many, /aria-label="1턴"/)
  })
})
