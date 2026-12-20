import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { LoreReport } from '../shared/chat/tokenReceipt.ts'

test('lore report distinguishes a missing record from an empty result and preserves insertion order', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { LoreReportPanel } = await vite.ssrLoadModule('/src/chat/context/LoreReport.tsx')
  const render = (report?: LoreReport, preview = false, expanded = false) =>
    renderToStaticMarkup(createElement(LoreReportPanel, { report, preview, expanded }))
  assert.match(render(), /로어북 목록 · 기록 없음/)
  assert.doesNotMatch(render(), /0개|0토큰/)
  const empty = render({ included: [], excluded: [], budget: 0 })
  assert.match(empty, /일반 0개/)
  assert.match(empty, /본문 0 \/ 0자/)
  assert.doesNotMatch(empty, /기록 없음|제외된 항목/)

  const privateFields = { content: '비공개 본문', input: '비공개 입력', keywords: ['비공개 키'] }
  const sample: LoreReport = {
    budget: 4000,
    included: [
      {
        id: 'hidden-id-2',
        title: '항구 <img>',
        trigger: 'input',
        tokens: 1000,
        chars: 2000,
        ...privateFields,
      },
      {
        id: 'hidden-id-1',
        title: '악사',
        trigger: 'state',
        tokens: 77,
        chars: 80,
        linked: true,
        group: '야간',
        dependencies: 2,
      },
    ],
    excluded: [
      {
        id: 'hidden-id-3',
        title: '길 안내',
        trigger: 'history',
        reason: 'loreBudget',
        chars: 2100,
        ...privateFields,
      },
      { id: 'hidden-id-4', title: '첫 만남', trigger: 'opening', reason: 'context' },
      { id: 'hidden-id-5', title: '교대', trigger: 'inverse', reason: 'group' },
      { id: 'hidden-id-6', title: '휴무', trigger: 'always', reason: 'dependency' },
      { id: 'hidden-id-7', title: '사본', trigger: 'always', reason: 'duplicate', linked: true },
      { id: 'hidden-id-8', title: '비움', trigger: 'always', reason: 'empty', chars: 0 },
    ],
  }
  const html = render(sample, false, true)
  assert.match(html, /이번 답변에 포함된 로어북/)
  assert.match(html, /일반 1개/)
  assert.match(html, /인물 연결 1개/)
  assert.match(html, /약 1,077토큰/)
  assert.match(html, /본문 2,080 \/ 4,000자/)
  assert.match(html, /그룹 · <bdi>야간/)
  assert.match(html, /의존 항목 2개/)
  assert.match(html, /항구 &lt;img&gt;[\s\S]*악사[\s\S]*제외된 항목 6개/)
  assert.doesNotMatch(html, /hidden-id|비공개|<img/)
  for (const label of ['로어북 한도', '입력 한도', '그룹 우선순위', '의존성 미충족', '중복 내용', '빈 내용'])
    assert.ok(html.includes(label))
  assert.equal(html.match(/<details[^>]* open/g)?.length, 1)
  const preview = render(sample, true)
  assert.match(preview, /포함 예정 로어북/)
  assert.match(preview, /제외 예정 항목 6개/)
  assert.doesNotMatch(preview, /이번 답변에 포함된|<details[^>]* open/)
})
