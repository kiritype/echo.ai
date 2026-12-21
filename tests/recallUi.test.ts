import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { defaultRecall, type Prefs } from '../shared/types.ts'
import { emptyInputParts, type RecallReport, type TokenReceipt } from '../shared/chat/tokenReceipt.ts'

test('room memory controls show disjoint ranges, continuous sensitivity and an always visible trade-off', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SessionPanel } = await vite.ssrLoadModule('/src/chat/session/SessionPanel.tsx')
  const render = (patch: Partial<Prefs> = {}, provider = 'openrouter') =>
    renderToStaticMarkup(
      createElement(SessionPanel, {
        active: 'memory',
        bot: { title: 'demo', characters: [] },
        settings: { chat: { model: 'demo', provider }, interval: 1, memoryPrompt: '', relationPrompt: '' },
        room: {
          memory: { facts: [], relations: [], summary: '' },
          messages: [
            { role: 'assistant', content: '시작' },
            ...Array(100)
              .fill([{ role: 'user' }, { role: 'assistant' }])
              .flat(),
          ],
          processed: 0,
          prefs: {
            userName: '테스트',
            maxTokens: 500,
            historyTurns: 6,
            factLimit: 20,
            summaryLength: 500,
            memoryPromptOverride: null,
            relationPromptOverride: null,
            summaryGuide: '',
            ...patch,
          },
        },
      }),
    )
  const html = render()
  assert.match(html, /aria-pressed="true">기본</)
  assert.match(html, /최근 원문<small>95~100턴/)
  assert.match(html, /이전 청크 전문<small>89~94턴/)
  assert.match(html, /검색 결과<small>1~88턴 중/)
  assert.match(html, /aria-label="이전 청크 자동 검색".*aria-pressed="true">키워드\+의미</)
  assert.match(html, /이 PC에서 뜻도 비교합니다. 검색 결과가 없을 수 있습니다/)
  assert.match(html, /의미 검색을 사용할 수 없으면 키워드로만 찾습니다/)
  const keyword = render({ searchMode: 'keyword' })
  assert.match(keyword, /aria-pressed="true">키워드</)
  assert.match(keyword, /이 PC에서 일치하는 단어로만 찾습니다/)
  assert.doesNotMatch(keyword, /의미 검색을 사용할 수 없으면/)
  assert.match(html, /aria-label="검색 결과"[^>]*min="1" max="12"[^>]*value="8"/)
  const compact = render({ historyTurns: 4, chunkTurns: 4, sensitivity: 25, recall: { ...defaultRecall, limit: 6 } })
  assert.match(compact, /aria-pressed="true">간결하게</)
  const wide = { historyTurns: 10, chunkTurns: 10, sensitivity: 75, recall: { ...defaultRecall, limit: 12 } }
  assert.match(render(wide), /aria-pressed="true">넉넉하게</)
  assert.match(render(wide), /aria-label="검색 결과"[^>]*max="12"[^>]*value="12"/)
  const wideManual = render({ ...wide, recall: { ...wide.recall, enabled: false } })
  assert.match(wideManual, /aria-label="직접 선택"[^>]*max="10"[^>]*value="10"/)
  assert.match(wideManual, /aria-pressed="true">넉넉하게</)
  assert.match(html, /aria-label="검색 감도"[^>]*min="0" max="100" step="1"[^>]*value="50"/)
  assert.match(html, /관련 없는 내용도 섞일 수 있습니다. 낮추면 더 적은 기억을 찾습니다/)
  assert.doesNotMatch(html, /<details[^>]*open=/)
  assert.match(html, /aria-label="검색 결과 입력 한도"[^>]*min="256" max="16384" step="256"[^>]*value="4096"/)
  assert.match(html, /외부 모델에 전송/)
  const manual = render({ recall: { ...defaultRecall, enabled: false } })
  assert.match(manual, /aria-pressed="true">사용 안 함</)
  assert.match(manual, /aria-label="직접 선택"[^>]*value="8"/)
  assert.doesNotMatch(manual, /aria-label="검색 결과"/)
  assert.match(manual, /aria-label="검색 감도"[^>]*disabled/)
  assert.match(manual, /낮추면 더 적은 기억/)
  const off = render({ historyTurns: 0 })
  assert.match(off, /disabled="" aria-pressed="true">사용 안 함</)
  assert.match(off, /disabled="" aria-pressed="false">키워드\+의미</)
  assert.match(off, /aria-label="이전 청크 전문"[^>]*disabled/)
  assert.doesNotMatch(off, /aria-label="검색 결과"/)
  const noChunks = render({ chunkTurns: 0, sensitivity: 0 })
  assert.match(noChunks, /검색 결과<small>1~94턴 중/)
  assert.match(noChunks, /aria-label="검색 감도"[^>]*value="0"/)
  assert.match(render({ sensitivity: 100 }), /aria-label="검색 감도"[^>]*value="100"/)
  const custom = render({ historyTurns: 3, recall: { enabled: true, limit: 2, budget: 768 } }, 'lmstudio')
  assert.match(custom, /최근 3턴의 키워드/)
  assert.match(custom, /aria-label="검색 결과 입력 한도"[^>]*value="768"/)
  assert.doesNotMatch(custom, /외부 모델에 전송/)
})

test('recall details show omissions and excerpts but only the preview exposes matched keywords', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RecallReportPanel } = await vite.ssrLoadModule('/src/chat/context/RecallReport.tsx')
  const { ReceiptDetails } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const report: RecallReport = {
    ...defaultRecall,
    recentTurns: 10,
    matches: 4,
    included: [
      { turn: 3, source: 'both', hits: 2, excerpt: true, tokens: 200 },
      { turn: 5, source: 'recent', hits: 1, excerpt: false, tokens: 220 },
    ],
  }
  const terms = [{ turn: 3, keywords: ['해시계', '<시계탑>'] }]
  const panel = (preview: boolean, patch: Partial<RecallReport> = {}, historyAvailable = 20) =>
    renderToStaticMarkup(
      createElement(RecallReportPanel, { preview, terms, report: { ...report, ...patch }, historyAvailable }),
    )
  assert.match(panel(true), /2턴 포함 예정/)
  assert.match(panel(true), /해시계 · &lt;시계탑&gt;/)
  assert.doesNotMatch(panel(false), /해시계/)
  const chunked: Partial<RecallReport> = {
    chunkTurns: 20,
    chunkAvailable: 1,
    sensitivity: 62,
    filtered: 3,
    uncovered: 1,
    matches: 2,
    included: [
      { turn: 3, source: 'input', hits: 2, excerpt: true, tokens: 200, score: 84 },
      { turn: 10, source: 'chunk', hits: 0, excerpt: false, tokens: 220 },
    ],
  }
  const recorded = panel(false, chunked)
  assert.match(recorded, /장기기억 청크.*이전 1\/1턴 · 검색 1턴/)
  assert.match(recorded, /검색 감도 62%.*검색 한도 200 \/ 4,096토큰/)
  assert.match(recorded, /감도 기준 미달 3턴.*미반영 키워드 1개.*상대 관련도 84점/)
  assert.doesNotMatch(recorded, /해시계|시계탑|undefined|키워드\+의미|의미 일치|키워드로 대체/)
  assert.match(panel(true, chunked), /해시계 · &lt;시계탑&gt;/)
  const none = { matches: 0, included: [] }
  const hybrid: Partial<RecallReport> = {
    ...chunked,
    method: 'hybrid',
    rejected: 7,
    included: [
      { turn: 3, source: 'input', semantic: true, hits: 2, excerpt: true, tokens: 200, score: 94 },
      { turn: 7, source: 'semantic', hits: 0, excerpt: false, tokens: 175 },
    ],
  }
  const selected = panel(true, hybrid)
  assert.match(selected, /키워드\+의미.*의미 일치 2턴/)
  assert.match(selected, /선별 기준 미달 7턴.*감도 기준 미달 3턴/)
  assert.match(selected, /3턴 · 발췌.*키워드 2개 일치.*의미 일치.*해시계/)
  assert.match(selected, /7턴 · 전문.*의미로 찾음.*약 175토큰/)
  assert.doesNotMatch(selected, /7턴 · 전문.*상대 관련도/)
  assert.doesNotMatch(selected, /키워드 0개 일치/)
  assert.doesNotMatch(panel(false, hybrid), /해시계|시계탑/)
  const empty = { ...none, chunkTurns: 20, sensitivity: 50 }
  assert.match(
    panel(true, { ...empty, method: 'hybrid', rejected: 5 }, 100),
    /키워드\+의미.*선별 기준 미달 5턴.*검색 결과 없음/,
  )
  assert.match(panel(true, { ...empty, method: 'fallback' }, 100), /의미 검색 불가 · 키워드로 대체/)
  assert.match(
    panel(false, { ...chunked, method: 'fallback' }),
    /의미 검색 불가 · 키워드로 대체.*키워드 2개 일치/,
  )
  assert.match(panel(false, { ...chunked, method: 'keyword' }), /class="recall-method">키워드</)
  assert.match(panel(true, { ...empty, enabled: false }), /자동 검색 꺼짐/)
  assert.match(panel(false, { ...empty, recentTurns: 0 }), /원문 0턴으로 중지/)
  const automaticOff = panel(true, {
    ...empty,
    enabled: false,
    limit: 12,
    matches: 1,
    included: [{ turn: 4, source: 'pin', hits: 0, excerpt: false, tokens: 90 }],
  })
  assert.match(automaticOff, /직접 선택 1턴.*자동 검색 꺼짐.*고정 1턴/)
  assert.match(automaticOff, /직접 선택 최대 10턴/)
  assert.doesNotMatch(automaticOff, /검색 감도|키워드로 대체|키워드\+의미/)
  assert.match(panel(true, none, 10), /오래된 대화 없음/)
  assert.match(panel(true, none), /일치하는 대화 없음/)
  assert.match(panel(false, { ...none, enabled: false }), /꺼짐/)
  assert.match(panel(false, { included: [] }), /4턴 제외/)
  const entry: TokenReceipt = {
    kind: 'retry',
    model: 'demo',
    provider: 'lmstudio',
    position: 40,
    at: 1,
    maxTokens: 600,
    usage: {},
    estimatedInput: 1500,
    historyIncluded: 7,
    historyAvailable: 20,
    turnNumber: 21,
    inputParts: { ...emptyInputParts(), recall: 420 },
    recallReport: report,
  }
  const receipt = (patch: object = {}) =>
    renderToStaticMarkup(createElement(ReceiptDetails, { entries: [{ ...entry, ...patch }] }))
  const html = receipt()
  assert.match(receipt({ recallReport: { ...report, ...hybrid } }), /키워드\+의미.*의미로 찾음/)
  assert.doesNotMatch(receipt({ recallReport: { ...report, ...hybrid } }), /해시계|시계탑/)
  assert.match(html, /3턴 · 발췌/)
  assert.match(html, /5턴 · 전문/)
  assert.match(html, /이번 입력과 최근 대화 · 키워드 2개 일치/)
  assert.match(html, /2턴 제외/)
  assert.match(html, /약 420 \/ 4,096토큰/)
  assert.match(html, /최근 10턴 중 3턴의 원문 제외/)
  const withRawPins = (turns: number[]) =>
    receipt({
      recallReport: {
        ...report,
        selected: turns.map((turn) => ({ turn, mode: 'pin', outcome: 'included', originalTokens: 90 })),
      },
    })
  assert.match(withRawPins([10, 11, 13]), /최근 10턴 중 1턴의 원문 제외/)
  assert.doesNotMatch(withRawPins([11, 12, 13]), /원문 제외/)
  assert.match(withRawPins([11, 13]), /턴당 약 90토큰/)
  assert.doesNotMatch(receipt({ historyAvailable: 7 }), /원문 제외/)
  assert.doesNotMatch(receipt({ recallReport: undefined, inputParts: { input: 20 } }), /과거 대화 검색|NaN/)

  const recovered: RecallReport = {
    ...report,
    recentMatches: 2,
    included: [
      report.included[0],
      { ...report.included[1], turn: 12, recentFallback: true, source: 'input' },
    ],
  }
  for (const view of [panel(true, recovered), receipt({ recallReport: recovered })]) {
    assert.match(view, /최근 10턴 이전 · 2턴 일치/)
    assert.match(view, /최근 대화 누락분 · 2턴 일치/)
    assert.match(view, /12턴 · 전문.*최근 대화 보완/)
  }
  assert.match(receipt({ recallReport: recovered }), /이 중 1턴은 검색으로 보완/)
  const onlyRecent = panel(true, { ...recovered, matches: 2, included: recovered.included.slice(1) }, 8)
  assert.match(onlyRecent, /최근 대화 누락분 · 2턴 일치/)
  assert.doesNotMatch(onlyRecent, /최근 10턴 이전|오래된 대화 없음/)
  const missing = { ...report, ...none, omittedCharacters: 2, omittedPinned: 1, omittedSummary: true }
  for (const view of [panel(true, missing), receipt({ recallReport: { ...missing, enabled: false } })]) {
    assert.match(view, /입력 한도.*조건부 인물 2명 · 고정 기억 1개 · 누적 요약/)
  }
  assert.doesNotMatch(html, /최근 대화 누락분|검색으로 보완|고정 기억/)

  const manual: RecallReport = {
    ...report,
    excludedCount: 2,
    matches: 3,
    selected: [
      { turn: 3, mode: 'once', outcome: 'included' },
      { turn: 4, mode: 'pin', outcome: 'included' },
      { turn: 17, mode: 'pin', outcome: 'history' },
    ],
    included: [
      { turn: 3, source: 'once', hits: 0, excerpt: true, tokens: 200 },
      { turn: 4, source: 'pin', hits: 0, excerpt: false, tokens: 100 },
      report.included[1],
    ],
  }
  for (const view of [panel(true, manual), receipt({ recallReport: manual })]) {
    assert.match(view, /이번 응답만 1턴.*고정 1턴/)
    assert.match(view, /3턴 · 발췌.*이번 응답만/)
    assert.match(view, /4턴 · 전문.*고정/)
    assert.match(view, /최근 대화 · 키워드 1개 일치/)
    assert.match(view, /최근 10턴 이전 · 3턴 후보/)
    assert.match(view, /17턴<\/b> · 고정 · 최근 원문으로 포함/)
    assert.match(view, /검색 제외 2턴 · 최근 원문과 공통 메모, 현재 사실/)
    assert.doesNotMatch(view, /role="alert"|키워드 0개|해시계|시계탑/)
  }
})

test('selection status survives empty and disabled searches and flags unsatisfied one-shot previews', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RecallReportPanel } = await vite.ssrLoadModule('/src/chat/context/RecallReport.tsx')
  const panel = (patch: Partial<RecallReport>, preview = true) => {
    const report: RecallReport = { ...defaultRecall, recentTurns: 10, matches: 0, included: [], ...patch }
    return renderToStaticMarkup(createElement(RecallReportPanel, { report, preview }))
  }
  for (const preview of [true, false]) {
    const raw = panel(
      {
        selected: [
          { turn: 3, mode: 'pin', outcome: 'included', originalTokens: 1234 },
          { turn: 7, mode: 'pin', outcome: 'history', originalTokens: 17 },
          { turn: 8, mode: 'pin', outcome: 'budget', originalTokens: 9300 },
        ],
      },
      preview,
    )
    assert.match(raw, /3턴<\/b> · 고정 · 원문 전체 포함 · 약 1,234토큰/)
    assert.match(raw, /7턴<\/b> · 고정 · 최근 원문으로 포함 · 약 17토큰/)
    assert.match(raw, /8턴<\/b> · 고정 · 미포함 · 입력 한도 부족 · 약 9,300토큰/)
    const history = panel({ selected: [{ turn: 9, mode: 'once', outcome: 'history' }] }, preview)
    assert.match(history, /9턴<\/b> · 이번 응답만 · 최근 원문으로 포함/)
    assert.match(history, /추가 인용 없음/)
    assert.doesNotMatch(history, /role="alert"|일치하는 대화 없음|키워드/)
    assert.match(panel({ excludedCount: 3 }, preview), /검색 제외 3턴/)
    const off = panel({ enabled: false, selected: [{ turn: 2, mode: 'pin', outcome: 'disabled' }] }, preview)
    assert.match(off, /고정 · 미포함 · 검색 꺼짐/)
    assert.match(off, /과거 대화 검색 · 꺼짐/)
    assert.doesNotMatch(off, /role="alert"/)
  }
  const missing: Partial<RecallReport> = {
    matches: 2,
    selected: [
      { turn: 1, mode: 'once', outcome: 'budget' },
      { turn: 2, mode: 'pin', outcome: 'limit' },
      { turn: 3, mode: 'pin', outcome: 'empty' },
      { turn: 4, mode: 'pin', outcome: 'unavailable' },
    ],
  }
  assert.match(panel(missing), /role="alert".*전송할 수 없습니다/)
  assert.doesNotMatch(panel(missing, false), /role="alert"|전송할 수 없습니다/)
  for (const preview of [true, false]) {
    const view = panel(missing, preview)
    assert.match(view, /이번 응답만 · 미포함 · 입력 한도 부족/)
    assert.match(view, /고정 · 미포함 · 불러올 턴 수 초과/)
    assert.match(view, /고정 · 미포함 · 인용할 본문 없음/)
    assert.match(view, /고정 · 미포함 · 이번 요청에서 사용할 수 없는 턴/)
  }
})

test('linked memory receipts distinguish the trigger from the actual covered turns and handle old receipts', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { ReceiptDetails, MemoryChangeList } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const base: TokenReceipt = {
    kind: 'memory',
    model: 'recorder',
    provider: 'lmstudio',
    position: 18,
    at: 1,
    maxTokens: 600,
    usage: {},
    estimatedInput: 500,
  }
  const render = (memory: TokenReceipt, linked = true) =>
    renderToStaticMarkup(
      createElement(ReceiptDetails, {
        roomId: 'example',
        entries: [
          linked
            ? {
                ...base,
                kind: 'retry',
                model: 'writer',
                position: 24,
                turnNumber: 12,
                historyIncluded: 10,
                historyAvailable: 11,
              }
            : memory,
        ],
        linkedMemory: linked ? memory : undefined,
      }),
    )
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
  const legacy = { revision: 7, interval: 1, consumed: 4, remaining: 6 }
  const partial = { ...legacy, throughTurn: 9, pendingTurns: 3 }
  const memory = { ...base, memoryUpdate: partial }
  assert.match(render(memory), /이 답변 미반영/)
  assert.match(render(memory), /9턴까지 반영 · 10~12턴 대기/)
  assert.match(render(memory, false), /9턴까지 반영 · 10~12턴 대기/)
  assert.match(
    render(
      { ...base, memoryUpdate: { ...partial, throughTurn: 0, pendingTurns: 1, consumed: 1, remaining: 2 } },
      false,
    ),
    /첫 장면만 반영 · 1턴 대기/,
  )
  const done = render({
    ...base,
    memoryUpdate: { ...partial, throughTurn: 12, pendingTurns: 0, remaining: 0 },
  })
  assert.match(done, /12턴까지 반영/)
  assert.doesNotMatch(done, /미반영|대기/)
  assert.match(render({ ...base, memoryUpdate: legacy }, false), /메시지 4개 반영 · 미반영 6개/)
  assert.doesNotMatch(render({ ...base, memoryUpdate: legacy }), /턴까지|NaN|undefined/)
  assert.match(render({ ...base, failed: true }), /기억 갱신 실패/)

  const changes = {
    invalidated: true,
    summary: '새 요약',
    summaryChanged: true,
    facts: ['현재 위치'],
    relations: [],
  }
  const details = (extra: object) =>
    renderToStaticMarkup(createElement(MemoryChangeList, { changes: { ...changes, ...extra } }))
  assert.match(
    details({ endedFacts: ['예전 위치'], pendingFacts: ['확인 대상'] }),
    /대화를 변경하기 전 기록.*추가된 장기 기억 1개.*현재 위치.*효력이 끝난 기억 1개.*예전 위치.*확인 대기 1개.*확인 대상/,
  )
  assert.doesNotMatch(details({}), /효력이 끝난 기억|확인 대기/)
})
