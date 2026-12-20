import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { currentFact, type MemoryFact } from '../shared/types.ts'

const old: MemoryFact = {
  id: 'old',
  content: '황동 열쇠를 부두에 맡겼다.',
  keywords: ['황동 열쇠'],
  pinned: true,
  manual: true,
  subject: '황동 열쇠',
  attribute: '보관 장소',
  validFrom: 0,
}
const next: MemoryFact = {
  ...old,
  id: 'suggestion',
  content: '황동 열쇠를 창고로 옮겼다.',
  keywords: ['열쇠', '창고'],
  pinned: false,
  manual: false,
  pending: true,
  replaces: 'old',
  validFrom: 2,
}
const legacy: MemoryFact = { id: 'legacy', content: '차를 좋아한다.', keywords: [], pinned: false }

test('memory editor separates current, proposed and ended facts and keeps old dates on reactivation', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { MemoryFacts } = await vite.ssrLoadModule('/src/chat/memory/MemoryFacts.tsx')
  const { MemoryVersions } = await vite.ssrLoadModule('/src/chat/memory/MemoryHistory.tsx')
  const { applyFact } = await vite.ssrLoadModule('/src/chat/memory/facts.ts')
  const render = (facts: MemoryFact[]) =>
    renderToStaticMarkup(createElement(MemoryFacts, { facts, turn: 3, busy: false }))
  const first = [old, legacy, next]
  const preview = render(first)
  assert.match(preview, /확인이 필요한 변경 1개/)
  assert.match(preview, /현재 기억 · 고정 · 직접 작성/)
  assert.match(preview, /황동 열쇠 · 보관 장소/)
  assert.match(preview, /첫 장면부터/)
  assert.match(preview, /시점 미상/)
  assert.match(preview, /사용 중인 기억 2개/)
  assert.equal(preview.match(/<textarea/g)?.length, 2)
  assert.match(render([next]), /새 기억으로 추가/)
  const incomplete = render([{ ...old, subject: '' }, next])
  assert.match(incomplete, /대상과 속성을 모두 입력하세요/)
  assert.match(incomplete, /<button[^>]*disabled[^>]*>변경 적용/)
  assert.match(incomplete, /<button[^>]*disabled[^>]*>사용 종료/)

  const sparse = { ...next, subject: undefined, attribute: undefined }
  const accepted = applyFact([old, sparse], sparse, 3)
  assert.equal(accepted[1].subject, old.subject)
  assert.equal(accepted[1].attribute, old.attribute)

  const applied: MemoryFact[] = applyFact(first, next, 3)
  assert.equal(old.validUntil, undefined)
  assert.deepEqual(applied[0], { ...old, validUntil: 3 })
  assert.deepEqual(applied[1], legacy)
  assert.equal(applied[2].validFrom, 3)
  assert.equal(applied[2].manual, true)
  assert.equal(applied[2].pinned, true)
  assert.equal(applied[2].replaces, undefined)
  assert.equal(applied[2].pending, undefined)
  assert.match(render(applied), /사용을 끝낸 기억 1개/)
  const restored: MemoryFact[] = applyFact(applied, applied[0], 6)
  assert.equal(restored[0].validUntil, 3)
  assert.equal(restored[2].validUntil, 6)
  assert.equal(restored[3].validFrom, 6)
  assert.equal(restored[3].content, old.content)
  assert.notEqual(restored[3].id, old.id)
  assert.deepEqual(restored.filter(currentFact), [legacy, restored[3]])

  // Explicit references work even with unclassified legacy facts. Equivalent keys also match.
  const proposal = { ...next, replaces: legacy.id, subject: '황동  열쇠' }
  const changed: MemoryFact[] = applyFact([old, legacy, proposal], proposal, 3)
  assert.deepEqual(
    changed.map((f) => f.validUntil),
    [3, 3, undefined],
  )
  assert.equal(changed[2].pinned, true)

  const version = (processed: number, invalidated?: boolean) =>
    renderToStaticMarkup(
      createElement(MemoryVersions, {
        room: { count: 3, messages: [{ role: 'assistant' }, { role: 'user' }, { role: 'assistant' }] },
        characters: [],
        userName: '여행자',
        history: [
          {
            id: 1,
            note: '기록',
            date: 0,
            invalidated,
            value: { processed, memory: { facts: [old], summary: '과거 내용', relations: [] } },
          },
        ],
      }),
    )
  assert.doesNotMatch(version(3), /현재 대화와 다른 기록/)
  assert.match(version(3, true), /현재 대화와 다른 기록/)
  assert.match(version(3, true), /이전 대화의 기록 불러오기/)
  const tooLong = version(5, true)
  assert.match(tooLong, /과거 내용/)
  assert.match(tooLong, /내용만 확인할 수 있습니다/)
  assert.match(tooLong, /<button[^>]+disabled/)
})
