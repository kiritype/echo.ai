import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { marked } from 'marked'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { seedIds, seeds } from '../server/seeds.ts'
import { defaultCode } from '../shared.ts'
import { invocation, renderComponent, renderWidget } from '../src/component.ts'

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

async function loadRenderer(t: import('node:test').TestContext) {
  // Load the same TSX and Markdown pipeline as the app, without opening a port.
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  return vite.ssrLoadModule('/src/RichText.tsx')
}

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
