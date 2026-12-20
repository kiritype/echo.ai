import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('pinned conversation list shows original pairs, budget and unpin controls', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { PinnedTurns, PinnedTurnList } = await vite.ssrLoadModule('/src/chat/messages/PinnedTurns.tsx')
  const props = {
    room: {
      messages: [
        { role: 'assistant', content: '첫 장면' },
        { role: 'user', content: '마중 나갈 곳은?' },
        { role: 'assistant', content: '<img src=x> 5번 출구\n오후 2시' },
        { role: 'user', content: '검색 제외한 질문' },
        { role: 'assistant', content: '검색 제외한 답변' },
        { role: 'user', content: '무슨 색 모자야?' },
        { role: 'assistant', content: '파란색이야.' },
        { role: 'user', content: '미완료' },
      ],
      messageIds: ['opening', 'u1', 'a1', 'u2', 'a2', 'u3', 'a3', 'u4'],
      turnRecall: { a1: 'pin', a2: 'exclude', a3: 'pin' },
    },
    settings: { chat: { provider: 'openrouter' }, contextSize: 8000 },
    input: '기억해?',
  }
  const trigger = renderToStaticMarkup(createElement(PinnedTurns, props))
  assert.match(trigger, /aria-haspopup="dialog"/)
  assert.match(trigger, /고정한 대화 \(2\)/)
  assert.doesNotMatch(trigger, /<dialog|마중 나갈 곳/)
  const list = (shortfall = 0) =>
    renderToStaticMarkup(
      createElement(PinnedTurnList, {
        ...props,
        context: {
          pinShortfall: shortfall,
          inputLimit: 4096,
          estimatedTokens: 3800,
          recallReport: {
            selected: [
              { turn: 1, mode: 'pin', outcome: shortfall ? 'budget' : 'included', originalTokens: 1100 },
              { turn: 2, mode: 'once', outcome: 'included' },
              { turn: 3, mode: 'pin', outcome: 'history', originalTokens: 35 },
            ],
          },
        },
      }),
    )
  const view = list()
  assert.match(view, /고정 원문 약 1,135토큰/)
  assert.match(view, /현재 입력 기준 · 전체 입력 약 3,800토큰 \/ 입력 한도 4,096토큰/)
  assert.match(view, /외부 모델에 전송/)
  assert.match(view, /3턴.*최근 원문에 포함 · 약 35토큰.*1턴.*원문 포함 · 약 1,100토큰/s)
  assert.match(view, /마중 나갈 곳은\?.*&lt;img src=x&gt; 5번 출구\n오후 2시/s)
  assert.doesNotMatch(view, /첫 장면|검색 제외한|미완료|<img /)
  assert.equal(view.match(/원문 이동/g)?.length, 2)
  const blocked = list(180)
  assert.match(blocked, /role="alert".*180토큰이 더 필요합니다/s)
  assert.match(blocked, /미포함 · 약 1,100토큰/)
  assert.equal(blocked.match(/고정 해제/g)?.length, 2)
})
