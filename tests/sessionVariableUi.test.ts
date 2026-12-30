import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { Store } from '../server/storage/store.ts'
import { seeds } from '../server/storage/seeds.ts'
import type { SessionVariables } from '../shared/chat/sessionVariables.ts'

const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
})
after(() => vite.close())
const { SessionPanel } = await vite.ssrLoadModule('/src/chat/session/SessionPanel.tsx')
const store = new Store(':memory:')
after(() => store.db.close())
const bot = seeds[0]
store.saveBot(bot)
const room = store.start(bot)
const sample: SessionVariables = {
  variables: [
    {
      id: 'item',
      key: 'potion',
      label: '치료 물약',
      kind: 'integer',
      initial: 3,
      value: 2,
      min: 0,
      unit: '개',
      maxDelta: 1,
    },
  ],
  rules: [],
  links: [],
}

function panel(config = sample, enabled = true, props = {}) {
  const prefs = { ...room.prefs, labs: { sessionVariables: enabled }, sessionVariables: config }
  return renderToStaticMarkup(
    createElement(SessionPanel, {
      room: { ...room, prefs },
      bot,
      settings: store.settings,
      active: 'variables',
      ...props,
    }),
  )
}

test('#206 room switch stays in Manage chat and the top-level Variables tab follows the room override', () => {
  const disabled = panel(sample, false)
  assert.doesNotMatch(disabled, /치료 물약|data-tab="variables"|aria-label="세션 변수" aria-pressed/)
  assert.match(disabled, /data-scope-target="lab-sessionVariables"/)
  const general = panel(sample, true, { active: 'general' })
  assert.match(general, /data-scope-target="lab-sessionVariables"/)
  assert.doesNotMatch(general, /치료 물약|인물 호감도/)
  assert.match(general, /aria-label="세션 변수" aria-pressed="false"/)
  const html = panel()
  assert.match(html, /aria-label="세션 변수" aria-pressed="true"/)
  assert.doesNotMatch(html, /class="sp-tools"|data-scope-target="lab-sessionVariables"/)
  assert.match(html, /치료 물약/)
  assert.match(html, /소지품 수량/)
  assert.match(html, /인물 호감도/)
  assert.match(html, /턴당 변화 한도/)
  assert.match(html, /value="potion"/)
  assert.match(panel(sample, true, { generating: true }), /<fieldset[^>]*disabled/)
})

const grouped: SessionVariables = {
  ...sample,
  variables: [
    ...sample.variables,
    {
      id: 'aff',
      key: 'affinity',
      label: '호감도',
      kind: 'integer',
      initial: 45,
      value: 45,
      min: 0,
      maxDelta: 5,
    },
  ],
  rules: [
    {
      id: 'r',
      enabled: true,
      event: '물약을 전달했다',
      effects: [
        { variableId: 'item', delta: -1 },
        { variableId: 'aff', delta: 5 },
      ],
    },
  ],
}

test('#208 one event previews all effects and flags unavailable quantities and duplicate events', () => {
  const html = panel(grouped)
  assert.match(html, /치료 물약 2 → 1개/)
  assert.match(html, /호감도 45 → 50/)
  assert.match(
    panel({ ...grouped, variables: grouped.variables.map((v) => ({ ...v, value: 0 })) }),
    /현재값에서는 적용할 수 없습니다/,
  )
  assert.match(
    panel({ ...grouped, rules: [...grouped.rules, { ...grouped.rules[0], id: 'r2' }] }),
    /같은 사건/,
  )
})

test('#207 template editor previews the room value and diagnoses missing keys before save', () => {
  const html = panel({
    ...sample,
    inputTemplate: '남은 물약 {{getvar::potion}}개',
    outputTemplate: '<b>{{getvar::potion}}</b>',
  })
  assert.match(html, /남은 물약 2개/)
  assert.match(html, /&lt;b&gt;2&lt;\/b&gt;/)
  assert.match(html, /potion \(치료 물약\) = 2개/)
  assert.match(html, /약 [0-9,]+토큰/)
  assert.match(panel({ ...sample, inputTemplate: '{{getvar::missing}}' }), /양식의 키/)
})

test('#207 delivery defaults to always, inserts the explicit slot, previews new and old forms and links full context', () => {
  const html = panel({
    ...sample,
    inputTemplate: '남은 물약 {{variables::potion}}개',
    outputTemplate: '표시 {{getvar::potion}}개',
  })
  assert.match(html, /value="always" selected=""/)
  assert.match(html, /title="{{variables::potion}}"/)
  assert.match(html, /남은 물약 2개/)
  assert.match(html, /표시 2개/)
  assert.match(html, /컨텍스트 미리보기/)
  const referenced = panel({
    ...sample,
    variables: sample.variables.map((v) => ({ ...v, delivery: 'referenced' })),
  })
  assert.match(referenced, /value="referenced" selected=""/)
})

test('#207 and #208 a local variable blocks the entire grouped rule and direct input slots but allows display and lore', () => {
  const local: SessionVariables = {
    ...grouped,
    variables: grouped.variables.map((v) => (v.id === 'item' ? { ...v, delivery: 'local' } : v)),
    outputTemplate: '남은 수량 {{variables::potion}}개',
  }
  const html = panel(local)
  assert.match(html, /value="local" selected=""/)
  assert.match(html, /로컬 전용 변수가 있어 규칙 전체를/)
  assert.match(html, /role="switch"[^>]*disabled/)
  assert.match(html, /남은 수량 2개/)
  assert.match(html, /로어북 연결/)
  assert.match(panel({ ...local, inputTemplate: '{{variables::potion}}' }), /로컬 전용 변수는 입력 양식에/)
})

const change = {
  variableId: 'item',
  label: '기존 물약',
  before: 3,
  after: 2,
  unit: '개',
  reason: '한 개 사용',
}
const selected = { changes: [change], display: '기존 표시' }
const alternative = { changes: [], display: '<b>다른 표시</b>', warning: 'missing' }
const current = { id: 'first', ordinal: 1, total: 2 }
const version = {
  id: 'second',
  ordinal: 2,
  total: 2,
  content: '다른 답변',
  assets: [],
  variableResult: alternative,
}
const stored = {
  ...room,
  count: 2,
  messageIds: ['question', 'answer'],
  messages: [
    { role: 'user', content: '질문' },
    { role: 'assistant', content: '기존 답변' },
  ],
  answerVersions: { answer: current },
  variableResults: { answer: selected },
}

test('#209 scene and variables compare confirmed values with the server projection without editing a candidate', () => {
  const snapshot = {
    ...stored,
    prefs: { ...room.prefs, labs: { sessionVariables: true }, sessionVariables: sample },
  }
  const candidate = {
    current,
    version,
    position: 1,
    updated: room.updated,
    variablePreview: { ...sample, variables: [{ ...sample.variables[0], value: 3 }] },
  }
  for (const active of ['variables', 'scene']) {
    const html = panel(sample, true, { room: snapshot, candidate, active })
    assert.match(html, /저장값/)
    assert.match(html, /다음 시작값/)
    assert.match(html, /2개<\/td><td>3개/)
    assert.doesNotMatch(html.match(/<table[^]*?<\/table>/)?.[0] ?? '', /<input/)
    assert.doesNotMatch(
      panel(sample, true, { room: snapshot, candidate: { ...candidate, updated: 0 }, active }),
      /다음 시작값/,
    )
  }
  assert.match(panel(sample, true, { room: snapshot, candidate }), /저장값을 수정/)
})

test('#207 and #209 each answer preview shows its own immutable plain-text result, or no result for a legacy version', async () => {
  const { displayAnswer } = await vite.ssrLoadModule('/src/chat/messages/AnswerVersions.tsx')
  const { AnswerHistory } = await vite.ssrLoadModule('/src/chat/messages/AnswerHistory.tsx')
  const preview = { current, version, position: 1, updated: room.updated }
  assert.deepEqual(displayAnswer(stored, preview).variableResults.answer, alternative)
  assert.equal(
    displayAnswer(stored, { ...preview, version: { ...version, variableResult: undefined } }).variableResults
      ?.answer,
    undefined,
  )
  assert.equal(stored.variableResults.answer, selected)
  const html = renderToStaticMarkup(
    createElement(AnswerHistory, { room: { ...stored, count: 4 }, bot, preview }),
  )
  assert.match(html, /&lt;b&gt;다른 표시&lt;\/b&gt;/)
  assert.match(html, /변경 미적용/)
  assert.doesNotMatch(html, /기존 표시/)
})

test('#209 scene and room settings show the saved path and later manual corrections, even after switching off', () => {
  const snapshot = {
    ...stored,
    prefs: { ...room.prefs, labs: { sessionVariables: true }, sessionVariables: sample },
    variableHistory: [
      {
        position: 2,
        at: 1700000000000,
        changes: [{ ...change, label: '수동 보정 물약', before: 2, after: 4 }],
      },
    ],
  }
  for (const active of ['scene', 'variables']) {
    const html = panel(sample, true, { active, room: snapshot })
    assert.match(html, /치료 물약/)
    assert.match(html, /기존 물약 3 → 2개/)
    assert.match(html, /수동 보정 물약 2 → 4개/)
    assert.match(html, /한 개 사용/)
  }
  const off = panel(sample, false, {
    active: 'scene',
    room: { ...snapshot, prefs: { ...snapshot.prefs, labs: { sessionVariables: false } } },
  })
  assert.match(off, /한 개 사용/)
})

test('#210 room-only lore conditions use IDs, permit restriction only for inverse entries and identify broken links', () => {
  const lore = {
    title: '유나의 부탁',
    id: 'quest',
    inverse: true,
    enabled: true,
    always: false,
    keywords: [],
    content: '이야기',
  }
  const linked: SessionVariables = {
    ...grouped,
    links: [
      {
        loreId: 'quest',
        mode: 'restrict',
        conditions: [
          { variableId: 'aff', op: 'gte', value: 50 },
          { variableId: 'item', op: 'ne', value: 0 },
        ],
      },
    ],
  }
  const html = panel(linked, true, { bot: { ...bot, lore: [lore] } })
  assert.match(html, /유나의 부탁/)
  assert.match(html, /value="gte" selected=""/)
  assert.match(html, /value="ne" selected=""/)
  assert.match(html, /기존 호출 제한/)
  assert.doesNotMatch(html, /<option value="add"/)
  assert.match(panel(linked, true, { bot: { ...bot, lore: [] } }), /연결 확인 필요/)
})
