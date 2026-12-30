import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { marked } from 'marked'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { seedIds, seeds } from '../server/storage/seeds.ts'
import { defaultCode } from '../shared/types.ts'
import { invocation, renderComponent, renderWidget } from '../src/widgets/component.ts'

const status = [{ name: 'Status', code: defaultCode }]

test('the studio guide tuner displays the supplied frequency only after the user clicks', () => {
  const guide = readFileSync(new URL('../manual/pages/studio.md', import.meta.url), 'utf8')
  const block = marked
    .lexer(guide)
    .find((token) => token.type === 'code' && token.lang === 'jsx' && token.text.includes('function Tuner('))
  assert.ok(block && block.type === 'code')
  const items = [{ name: 'Tuner', code: block.text }]
  const source = '<Tuner band="101.3" />'
  const initial = renderComponent(source, items, new Map())
  assert.doesNotMatch(initial.html, /101\.3/)
  assert.match(renderComponent(source, items, new Map(initial.actions)).html, /<strong>101\.3 MHz<\/strong>/)
})

async function createRenderer(t: import('node:test').TestContext) {
  // Load the same TSX and Markdown pipeline as the app, without opening a port.
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  return vite
}

async function loadRenderer(t: import('node:test').TestContext, path = '/src/shared/ui/RichText.tsx') {
  return (await createRenderer(t)).ssrLoadModule(path)
}

test('receipt distinguishes estimated body tokens and unreported reasoning from explicit zero', async (t) => {
  const { ReceiptDetails } = await loadRenderer(t, '/src/chat/context/TokenReceipts.tsx')
  const render = (usage: object) =>
    renderToStaticMarkup(
      createElement(ReceiptDetails, {
        entries: [
          {
            kind: 'chat',
            model: 'demo',
            provider: 'custom',
            position: 1,
            at: 0,
            estimatedInput: 210,
            estimatedVisible: 15,
            maxTokens: 1024,
            usage,
          },
        ],
      }),
    ).replace(/<[^>]+>/g, ' ')
  assert.match(render({}), /본문\s+약 15/)
  assert.match(render({}), /추론\s+미제공/)
  assert.match(render({}), /비용 미확인/)
  assert.match(render({ costUsd: 0 }), /제공사 보고액 기준 예상 비용 0원 \(\$0\)/)
  const reported = render({ input: 220, visible: 12, reasoning: 0, output: 12 })
  assert.match(reported, /추론\s+0/)
  assert.match(reported, /본문\s+12/)
  assert.doesNotMatch(reported, /약 15/)
})

test('receipts separate chat body, extraction output, and per-model costs even for shared names', async (t) => {
  const { ReceiptDetails, AnswerReceiptButton } = await loadRenderer(t, '/src/chat/context/TokenReceipts.tsx')
  const report = { included: [{ id: 'p', title: '항구', trigger: 'input', tokens: 30 }], excluded: [] }
  const answer = {
    kind: 'chat',
    model: 'shared',
    provider: 'google',
    connectionId: 'writer',
    usage: { input: 110, visible: 31, output: 45, reasoning: 14, costUsd: 0.1 },
    maxTokens: 1024,
    loreReport: report,
  }
  const retry = { ...answer, kind: 'retry', usage: { input: 120, visible: 35, output: 40 } }
  const memory = {
    kind: 'memory',
    model: 'shared',
    provider: 'openrouter',
    connectionId: 'memory',
    usage: { input: 50, visible: 7, output: 8, reasoning: 1 },
    rates: { input: 2, output: 5 },
    maxTokens: 512,
  }
  const render = (entries: object[], aggregate = false) =>
    renderToStaticMarkup(createElement(ReceiptDetails, { entries, aggregate, expandLore: true }))
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
  const combined = render([memory, retry, answer], true)
  assert.match(combined, /입력 280 대화 본문 66 추론 15 .*총 출력 93/)
  assert.match(combined, /예상 비용 135원 \(\$0\.10014\) · 2\/3건만 합산/)
  assert.equal(combined.match(/1달러 = 1,350원 · 추가 비용 0%/g)?.length, 1)
  assert.match(
    combined,
    /기억·관계 · OpenRouter · shared · 1건 입력 50 · 기억 출력 7 · 추론 1 · 총 출력 8 예상 비용 1원 미만 \(\$0\.00014\)/,
  )
  assert.match(
    combined,
    /대화 · Google AI Studio · shared · 2건 입력 230 · 본문 66 .*제공사 보고액 기준 예상 비용 135원 \(\$0\.1\) · 1\/2건만 합산/,
  )
  assert.doesNotMatch(combined, /항구|이번 답변에 포함된 로어북/)
  assert.doesNotMatch(render([answer], true), /항구/)
  assert.match(render([answer]), /이번 답변에 포함된 로어북.*항구/)
  assert.match(render([{ ...answer, loreReport: undefined }]), /로어북 목록 · 기록 없음/)
  assert.match(render([memory]), /기억·관계 · OpenRouter · shared · 총 출력 한도 512토큰.*기억 출력 7/)
  assert.match(render([memory]), /100만 토큰당 입력 2,700원 · 출력 6,750원/)
  assert.doesNotMatch(render([memory]), /본문|로어북|Google/)
  const counts = { count: 0, linked: 1, excluded: 2 }
  const button = (latest: boolean, lore?: typeof counts) =>
    renderToStaticMarkup(createElement(AnswerReceiptButton, { latest, lore, open: () => {} }))
  assert.match(button(true, counts), /로어북 0개 · 인물 연결 1개 · 제외 2개/)
  assert.match(button(true), /로어북 기록 없음/)
  assert.doesNotMatch(button(false, counts), /로어북/)
})

test('edited replies open the receipt and lore of the selected generation only', async (t) => {
  const { ReceiptList } = await loadRenderer(t, '/src/chat/context/TokenReceipts.tsx')
  const reply = {
    kind: 'retry',
    messageId: 'answer',
    answerVersionId: 'b',
    position: 1,
    turnNumber: 1,
    at: 1000,
    provider: 'google',
    model: 'writer',
    maxTokens: 512,
    usage: { input: 153, visible: 42 },
    loreReport: {
      included: [{ id: 'port', title: '항구', trigger: 'state', tokens: 21 }],
      excluded: [{ id: 'map', title: '지도', trigger: 'input', reason: 'context' }],
    },
  }
  const other = {
    ...reply,
    usage: { input: 999, visible: 77 },
    loreReport: { included: [{ id: 'tower', title: '등대', trigger: 'always', tokens: 10 }], excluded: [] },
  }
  const entries = [
    { ...other, answerVersionId: 'c' },
    { ...other, messageId: 'another' },
    { ...other, failed: true },
    { ...other, detached: true },
    { ...other, kind: 'memory' },
    { ...other, answerVersionId: undefined },
    reply,
    { ...other, kind: 'chat', answerVersionId: 'answer' },
  ]
  const render = (id: string, edited = true, priorInput = false) =>
    renderToStaticMarkup(
      createElement(ReceiptList, {
        entries,
        roomId: 'room',
        position: 1,
        messageId: 'answer',
        answerVersion: { id, ordinal: 2, total: 3, edited, priorInput },
      }),
    )
  const html = render('b')
  assert.match(html, /답변 생성 당시의 기록/)
  assert.match(html, /class="lore-report" open.*항구.*상태창.*지도.*입력 한도/)
  assert.match(html.replace(/<[^>]+>/g, ' '), /본문\s+42/)
  assert.doesNotMatch(html, /기록 없음|등대/)
  assert.doesNotMatch(render('b', false), /답변 생성 당시의 기록/)
  assert.match(render('b', false, true), /답변 생성 당시의 기록.*항구/)
  assert.match(render('c'), /등대/)
  assert.match(render('missing'), /기록 없음/)
  assert.doesNotMatch(render('missing'), /답변 생성 당시의 기록|항구|등대/)
})

test('receipt options and details distinguish the confirmed reply from another version being read', async (t) => {
  const { ReceiptList } = await loadRenderer(t, '/src/chat/context/TokenReceipts.tsx')
  const base = {
    kind: 'retry',
    messageId: 'reply',
    position: 1,
    turnNumber: 1,
    at: 1000,
    provider: 'vertex',
    model: 'writer',
    maxTokens: 512,
    usage: { input: 100 },
  }
  const show = (id: string, status: string) => {
    const entries = [
      { ...base, answerVersionId: 'c', replyVersion: { ordinal: 3, total: 3 } },
      { ...base, answerVersionId: 'b', replyVersion: { ordinal: 2, total: 3, status } },
      { ...base, answerVersionId: 'a', kind: 'chat', replyVersion: { ordinal: 1, total: 3 } },
      { ...base, failed: true },
      { ...base, kind: 'memory' },
      { ...base, detached: true },
      base,
    ]
    return renderToStaticMarkup(
      createElement(ReceiptList, {
        entries,
        roomId: 'example',
        position: 1,
        messageId: 'reply',
        answerVersion: { id },
      }),
    ).split('</select>')
  }
  const [options, preview] = show('a', 'confirmed')
  assert.equal(options.match(/버전 \d\/3/g)?.length, 3)
  assert.match(options, /버전 2\/3 · 확정본/)
  assert.match(preview, /버전 1\/3/)
  assert.doesNotMatch(preview, /확정본|저장본/)
  assert.match(show('b', 'confirmed')[1], /버전 2\/3 · 확정본/)
  assert.match(show('b', 'saved')[1], /버전 2\/3 · 저장본/)
  assert.doesNotMatch(show('missing', 'saved')[1], /버전 \d\/3/)
})

test('receipt totals and context previews apply the current conversion once to raw dollar amounts', async (t) => {
  const vite = await createRenderer(t)
  const { CostDisplayProvider } = await vite.ssrLoadModule('/src/shared/ui/CostDisplay.tsx')
  const { ReceiptDetails } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const { ContextStats } = await vite.ssrLoadModule('/src/chat/context/ContextPreview.tsx')
  const render = (child: ReturnType<typeof createElement>, currency = 'KRW') =>
    renderToStaticMarkup(
      createElement(
        CostDisplayProvider,
        { value: { currency, exchangeRate: 1500, extraPercent: 10 } },
        child,
      ),
    )
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
  const entry = {
    kind: 'chat',
    model: 'demo',
    provider: 'google',
    maxTokens: 1024,
    usage: { input: 100, output: 20, costUsd: 0.0004 },
    rates: { input: 1, output: 2, cacheRead: 0, request: 0.01 },
  }
  const receipt = createElement(ReceiptDetails, { entries: [entry] })
  assert.match(render(receipt), /1원 미만 \(\$0\.0004\) 1달러 = 1,500원 · 추가 비용 10%/)
  assert.match(render(receipt), /입력 1,650원 · 출력 3,300원 · 캐시 읽기 0원 · 요청당 17원/)
  const total = render(createElement(ReceiptDetails, { entries: [entry, entry] }))
  assert.match(total, /제공사 보고액 기준 예상 비용 1원 \(\$0\.0008\)/)
  assert.match(
    render(receipt, 'USD'),
    /제공사 보고액 \$0\.0004 USD 원금 기준 100만 토큰당 입력 \$1 · 출력 \$2/,
  )
  const preview = createElement(ContextStats, {
    spec: {
      estimatedTokens: 100,
      estimatedInputCostUsd: 0.1,
      estimatedCostUsd: 0.2,
      route: { local: false },
    },
    room: { prefs: { maxTokens: 1024 } },
    settings: { contextSize: 4096 },
  })
  assert.match(
    render(preview),
    /입력 165원 \(\$0\.1\) · 출력 한도까지 사용 시 합계 330원 \(\$0\.2\) 1달러 = 1,500원 · 추가 비용 10%/,
  )
  assert.match(render(preview, 'USD'), /입력 \$0\.1 · 출력 한도까지 사용 시 합계 \$0\.2 USD 원금 기준/)
})

test('receipts show cache coverage, hit rate and net price differences per role without changing charges', async (t) => {
  const vite = await createRenderer(t)
  const { CostDisplayProvider } = await vite.ssrLoadModule('/src/shared/ui/CostDisplay.tsx')
  const { ReceiptDetails } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const render = (entries: object[], currency = 'KRW', extraPercent = 0) =>
    renderToStaticMarkup(
      createElement(
        CostDisplayProvider,
        { value: { currency, exchangeRate: 1350, extraPercent } },
        createElement(ReceiptDetails, { entries }),
      ),
    )
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
  const chat = {
    kind: 'chat',
    provider: 'google',
    model: 'demo',
    maxTokens: 4096,
    usage: { input: 20_000, cacheRead: 12_000, output: 3_000, costUsd: 0.09 },
    rates: { input: 4, cacheRead: 0.2, output: 20 },
  }
  const memory = {
    ...chat,
    kind: 'memory',
    usage: { input: 10_000, cacheRead: 0, cacheWrite: 2_000, output: 500 },
    rates: { ...chat.rates, cacheWrite: 5 },
  }
  const legacy = { ...chat, kind: 'retry', usage: { input: 1_000, output: 100 } }
  assert.match(render([legacy]), /입력 캐시 사용량 미제공 집계 제외 · 미제공 1건/)
  assert.doesNotMatch(render([legacy]), /적중 요청|캐시 적중률 0%/)
  const single = render([chat])
  assert.match(single, /제공사 보고액 기준 예상 비용 122원 \(\$0\.09\)/)
  assert.match(
    single,
    /캐시 적중률 60% 읽기 12,000 \/ 입력 20,000토큰 적중 요청 1\/1건 쓰기 미제공 단가 기준 예상 절감액 62원 \(\$0\.0456\)/,
  )
  assert.match(render([chat], 'KRW', 10), /예상 절감액 68원/)
  assert.match(render([chat], 'USD', 10), /예상 절감액 \$0\.0456/)
  assert.match(render([{ ...chat, rates: undefined }]), /예상 절감액 미확인/)
  assert.match(render([{ ...chat, usage: { input: 20_000, cacheRead: 1 } }]), /캐시 적중률 0.1% 미만/)
  assert.match(render([{ ...chat, usage: { input: 20_000, cacheRead: 19_999 } }]), /캐시 적중률 99.9% 초과/)
  const summary = render([chat, memory, legacy])
  assert.match(
    summary,
    /캐시 적중률 40% 읽기 12,000 \/ 입력 30,000토큰 적중 요청 1\/2건 집계 제외 · 미제공 1건 쓰기 2,000토큰 \(1\/3건\)/,
  )
  assert.match(summary, /예상 절감액 59원 \(\$0\.0436\) \(2\/3건\)/)
  assert.match(
    summary,
    /모델별 사용량 대화 .*캐시 적중률 60% 읽기 12,000 \/ 입력 20,000토큰 적중 요청 1\/1건 집계 제외 · 미제공 1건 .*예상 절감액 62원 \(1\/2건\)/,
  )
  assert.match(
    summary,
    /기억·관계 · Google.*캐시 적중률 0% 읽기 0 \/ 입력 10,000토큰 적중 요청 0\/1건 쓰기 2,000토큰 단가 기준 예상 추가 비용 3원/,
  )
  const partial = { ...chat, estimatedInput: 500, usage: { cacheRead: 50 } }
  const mixed = render([chat, partial])
  assert.match(mixed, /적중률 60% 읽기 12,000 \/ 입력 20,000토큰 적중 요청 1\/1건/)
  assert.match(mixed, /집계 제외 · 미제공 1건 전체 읽기 12,050토큰/)
  const empty = { ...chat, usage: { input: 0, cacheRead: 0 } }
  const invalid = { ...chat, usage: { input: 100, cacheRead: 101 } }
  assert.match(render([empty, invalid]), /적중률 미확인 집계 제외 · 입력 0토큰 1건 · 수치 오류 1건/)
  assert.doesNotMatch(render([invalid]), /적중 요청|적중률 0%|입력 캐시 사용량 미제공/)
})

test('cache details distinguish token share, requests with reads and missing data in all locales', async (t) => {
  const vite = await createRenderer(t)
  const { ReceiptDetails } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const entries = [{ cacheRead: 200 }, { cacheRead: 0 }, {}].map((usage) => ({
    kind: 'chat',
    provider: 'vertex',
    model: 'gemini-4-carbon',
    cacheOptimization: 'interactions',
    maxTokens: 1024,
    usage: { input: 10_000, ...usage },
  }))
  for (const [locale, expected] of [
    ['ko', '캐시 적중률 1% 읽기 200 / 입력 20,000토큰 적중 요청 1/2건 집계 제외 · 미제공 1건'],
    [
      'en',
      'Cache hit rate 1% Read 200 / Input 20,000 tokens Requests with hits 1/2 Excluded from hit rate · Unreported 1',
    ],
    [
      'ja',
      'キャッシュヒット率 1% 読み取り 200 / 入力 20,000 トークン ヒットしたリクエスト 1/2件 集計対象外 · 未報告 1件',
    ],
  ]) {
    setPreference(locale)
    const receipt = renderToStaticMarkup(createElement(ReceiptDetails, { entries, aggregate: true }))
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
    // The room total and the single model group both use these three requests.
    assert.equal(receipt.split(expected).length - 1, 2, locale)
  }
})

test('a Guidance opening remains above user-first chats and never duplicates an assistant opening', async (t) => {
  const { RoomIntro } = await loadRenderer(t, '/src/chat/Chat.tsx')
  const story = { ...seeds[0], greeting: '' }
  const guide = { id: 'guide', name: 'Guidance', description: '', code: '<div>안내</div>' }
  const guided = { ...story, components: [guide] }
  const render = (bot: typeof story, first?: 'user' | 'assistant') =>
    renderToStaticMarkup(createElement(RoomIntro, { bot, first }))
  assert.match(render(guided), /작품 시작 안내/)
  assert.equal(render(guided, 'user'), render(guided))
  assert.equal(render(guided, 'assistant'), '')
  assert.match(render(story), /첫 장면을 열어/)
  assert.equal(render(story, 'user'), '')
})

test('only standalone registered calls and explicit JSX fences become widgets', async (t) => {
  const { richBlocks } = await loadRenderer(t)
  const components = seeds.find((bot) => bot.id === seedIds.frequency)!.components
  const call = '<Signal place="옥상 송신탑" bond="기억의 틈" time="02:00" />'
  const widgets = (text: string) =>
    richBlocks(text, components).flatMap((part: { jsx?: string }) => part.jsx ?? [])
  assert.deepEqual(widgets(call + '\n다음 장면'), [call])
  assert.deepEqual(widgets('앞\n' + call + '\n뒤'), [call])
  assert.deepEqual(widgets('```jsx\n<Signal />\n```'), ['<Signal />'])
  for (const text of [
    '<Unknown />',
    '중간 <Signal /> 예시',
    '`<Signal />`',
    '`\n<Signal />\n`',
    '    <Signal />',
    '```\n<Signal />\n```',
    '~~~markdown\n<Signal />\n~~~',
    '```jsx\n<Signal />',
  ]) {
    assert.deepEqual(widgets(text), [], text)
  }
})

test('large supported widgets stay interactive while unsupported registered code gets a read-only summary', () => {
  const large = defaultCode.padEnd(100_000)
  const full = renderWidget('<Status value={72} />', [{ name: 'Status', code: large }], new Map())
  assert.equal(full.kind, 'interactive')
  assert.match(full.html, /72%/)
  assert.throws(() => renderComponent('<Status />', [{ name: 'Status', code: large + ' ' }], new Map()))
  const code = 'function Cards(props) { return props.items.map(item => <b>{item.title}</b>) }'
  const items = [{ name: 'Cards', code }]
  const source = '<Cards items={[{title:"여권",active:true}, {title:"열쇠", count:2}]} visible />'
  const result = renderWidget(source, items, new Map())
  assert.equal(result.kind, 'summary')
  assert.deepEqual(result.props.get('items'), [
    { title: '여권', active: true },
    { title: '열쇠', count: 2 },
  ])
  assert.equal(result.props.get('visible'), true)
  assert.equal(items[0].code, code)
  const simple = renderWidget('<Cards badge="초대" />', items, new Map())
  assert.equal(simple.kind, 'summary')
  assert.equal(simple.props.get('badge'), '초대')
})

test('read-only summaries cannot run expressions or display unregistered widgets or unlimited data', () => {
  const unsupported = [{ name: 'Status', code: 'function Status(props) { return <svg/> }' }]
  for (const source of [
    '<Unknown count="3" />',
    '<Status {...other} />',
    '<Status items={[...other]} />',
    '<Status data={{key: document.cookie}} />',
    '<Status data={{[run()]: 1}} />',
    '<Status data={{get key() { return 1 }}} />',
    '<Status data={window.open("/")} />',
    '<Status onClick={() => alert(1)} />',
    '<Status data={[[[[[[[[[1]]]]]]]]]} />',
    "<Status data='[[[[[[[[[1]]]]]]]]]' />",
    '<Status data={[' + '1,'.repeat(1200) + ']} />',
  ])
    assert.throws(() => renderWidget(source, unsupported, new Map()), Error, source)
})

test('summaries escape markup and resolve Asset codes only against this work’s local gallery', async (t) => {
  const { WidgetSummary } = await loadRenderer(t)
  const components = ['Asset', 'Card'].map((name) => ({
    name,
    code: 'function Demo() { return <iframe /> }',
  }))
  const bot = {
    characters: [{ id: '1', name: '가을' }],
    images: [
      { name: 'C001_001_001', url: '/uploads/default.webp', characterId: '1' },
      { name: 'C001_001_002', url: '/art/smile.webp', characterId: '1' },
      { name: 'C002_001_001', url: 'https://example.org/external.webp' },
    ],
  }
  const render = (source: string) => {
    const result = renderWidget(source, components, new Map())
    assert.equal(result.kind, 'summary')
    return renderToStaticMarkup(createElement(WidgetSummary, { result, bot }))
  }
  const text = render(`<Card data='[{"일정":"&lt;script&gt;","수량":0}]' extra="https://example.org/" />`)
  assert.match(text, /일정/)
  assert.match(text, /&lt;script&gt;/)
  assert.match(text, />0</)
  assert.doesNotMatch(text, /<script|<a |<iframe/)
  const exact = render('<Asset c="C001" o="001" e="002" />')
  assert.match(exact, /가을/)
  assert.match(exact, /src="\/art\/smile.webp"/)
  assert.match(render('<Asset c="001" o="001" e="777" />'), /src="\/uploads\/default.webp"/)
  assert.match(render('<Asset c="C001" o="001" />'), /src="\/uploads\/default.webp"/)
  for (const source of [
    '<Asset c="C002" o="001" e="001" />',
    '<Asset c="C001" o="002" e="001" />',
    '<Asset c="C001" o="001" e="../image" />',
    '<Card c="C001" o="001" e="002" />',
  ])
    assert.doesNotMatch(render(source), /<img|src=/)
})

test('the initial radio scene switches between broadcast and signal information', () => {
  const radio = seeds.find((bot) => bot.id === seedIds.frequency)!
  const block = marked.lexer(radio.greeting).find((token) => token.type === 'code' && token.lang === 'jsx')
  assert.ok(block && block.type === 'code')
  const initial = renderComponent(block.text, radio.components, new Map())
  assert.match(initial.html, /수신 시각/)
  const selected = new Map([initial.actions[1]])
  assert.match(initial.html, /신호 정보/)
  assert.match(renderComponent(block.text, radio.components, selected).html, /약한 잡음/)
  const updated = renderComponent('<Signal signal="수신 양호" />', radio.components, selected)
  assert.match(updated.html, /수신 양호/)
  assert.doesNotMatch(updated.html, /수신 시각/)
  const extra = renderComponent(
    '<Signal place="옥상 송신탑" bond="기억의 틈" time="02:00" />',
    radio.components,
    new Map(),
  )
  assert.match(extra.html, /02:00.*옥상 송신탑/)
  assert.doesNotMatch(extra.html, /기억의 틈|관계/)
})

test('registered JSX accepts initial props and produces bounded button updates', () => {
  const source = '<Status value={79} />'
  const result = renderComponent(source, status, new Map())
  assert.match(result.html, /79%/)
  assert.match(result.html, /data-action="0"/)
  assert.doesNotMatch(result.html, /onClick|setScore/)
  const next = renderComponent(source, status, new Map(result.actions))
  assert.match(next.html, /80%/)
  assert.match(renderComponent('<Status />', status, new Map()).html, /55%/)
})

test('chat invocations allow only a registered component and literal properties', () => {
  assert.deepEqual(
    [...invocation('<Card name="푸른 별" active bonus={-8} />').props],
    [
      ['name', '푸른 별'],
      ['active', true],
      ['bonus', -8],
    ],
  )
  for (const source of [
    '<Unknown />',
    '<Status value={fetch("/")} />',
    '<Status value={document.cookie} />',
    '<Status {...props} />',
    '<Status><script /></Status>',
    '<Status />; location = "/"',
    'const a = <Status />',
    '<Status value={() => alert()} />',
  ])
    assert.throws(() => renderComponent(source, status, new Map()), Error, source)
})

test('component and prop data stay inert, including strings resembling HTML', () => {
  const components = [{ name: 'Card', code: '({ label }) => <strong>{label}</strong>' }]
  const source = '<Card label="&lt;/strong&gt;&lt;script&gt;" />'
  assert.equal(
    renderComponent(source, components, new Map()).html,
    '<strong>&lt;/strong&gt;&lt;script&gt;</strong>',
  )
  for (const code of [
    'function Card() { while (true) {} return <div /> }',
    '<img src="https://example.org/" />',
    '<button onClick={() => window.open("/")}>open</button>',
    '<div dangerouslySetInnerHTML={{ __html: "unsafe" }} />',
    '<div style={{ background: "url(https://example.org)" }} />',
    '<script>{props.label}</script>',
    '<span>{props.constructor.constructor("return window")()}</span>',
    '<div>{parent.document.cookie}</div>',
    'export default function Card() { return fetch("/") }',
  ])
    assert.throws(() => renderComponent(source, [{ name: 'Card', code }], new Map()), Error, code)
})
