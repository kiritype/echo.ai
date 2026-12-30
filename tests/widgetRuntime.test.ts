import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { runInNewContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer, type ViteDevServer } from 'vite'
import { renderWidget, widgetInputs } from '../src/widgets/component.ts'
import { widgetCall } from '../shared/widgets/widgetCall.ts'
import { widgetKey } from '../shared/widgets/widgetKey.ts'

let vite: ViteDevServer
let rich: typeof import('../src/shared/ui/RichText.tsx')
let runtime: typeof import('../src/widgets/ReactWidget.tsx')

before(async () => {
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  rich = (await vite.ssrLoadModule('/src/shared/ui/RichText.tsx')) as typeof rich
  runtime = (await vite.ssrLoadModule('/src/widgets/ReactWidget.tsx')) as typeof runtime
})
after(() => vite?.close())

const status = {
  id: 'status',
  name: 'Status',
  description: '',
  code: 'function Status({data}) { return <div>{data.items.map(item => <b>{item}</b>)}</div> }',
}
const components = [
  status,
  { ...status, id: 'asset', name: 'Asset', code: '<div />' },
  { ...status, id: 'community', name: 'Community', code: '<div />' },
]
const data = { turn: 3, location: '도서관', items: ['열쇠', '지도'], veil: { enabled: true, integrity: 78 } }
const card = `<Status
  data='${JSON.stringify(data, null, 2)}'
  active
/>`
const image = '<Asset c="C001" o="001" e="001" />'

test('a multiline widget survives Markdown, JSON decoding and handoff to a complex component', () => {
  const body = `책을 펼쳤다.\n${card}\n**다음 장면**`
  for (const text of [body, body.replaceAll('\n', '\r\n')]) {
    const parts = rich.richBlocks(text, components)
    assert.equal(parts.length, 3)
    assert.match(parts[0].html!, /책을 펼쳤다/)
    assert.equal(parts[1].jsx, card)
    assert.match(parts[2].html!, /<strong>다음 장면<\/strong>/)
    const result = renderWidget(parts[1].jsx, components, new Map())
    assert.equal(result.kind, 'summary')
    assert.deepEqual(Object.fromEntries(result.props), { data, active: true })
  }
})

test('complete JSX groups split in order while incomplete fences and quoted tag-like text stay intact', () => {
  const entries = [['일반', '<Asset />', '기록원', 3, 1, 1, '3 > 1', [['독자', '확인', 0]]]]
  const note = `<Community data='${JSON.stringify(entries)}' />`
  const block = [image, card, note].join('\n\n')
  const widgets = (text: string) => rich.richBlocks(text, components).flatMap((part) => part.jsx ?? [])
  assert.deepEqual(widgets(block), [image, card, note])
  assert.deepEqual(widgets('~~~jsx\n' + block + '\n~~~'), [image, card, note])
  assert.deepEqual(widgets('~~~jsx\n' + block), [])
  assert.deepEqual(widgets('~~~text\n' + block + '\n~~~'), [])
  assert.deepEqual(widgetInputs(note).props.get('data'), entries)
  assert.equal(widgetCall.exec(note + '\n' + image)?.[0], note + '\n')
  assert.equal(widgetCall.exec(card + ' 설명'), null)
  assert.equal(widgetCall.exec(card.slice(0, -1)), null)
  const mixed = widgets('~~~jsx\n' + image + '\n<Unknown />\n~~~')
  assert.equal(mixed.length, 1)
  assert.throws(() => renderWidget(mixed[0], components, new Map()))
})

test('widget props allow literal records, arrays and plain text but never executable expressions or React internals', () => {
  const source = `<Status data={{items:["지도",null], count:-1}} text="[미정]" open />`
  assert.deepEqual(Object.fromEntries(widgetInputs(source).props), {
    data: { items: ['지도', null], count: -1 },
    text: '[미정]',
    open: true,
  })
  for (const key of ['__proto__', 'prototype', 'constructor', 'key', 'ref', 'dangerouslySetInnerHTML']) {
    assert.throws(() => widgetInputs(`<Status ${key}="x" />`), Error, key)
  }
  for (const prop of [
    `data='[{"__proto__":{"value":1}}]'`,
    'data={{details:{constructor:1}}}',
    'data={{prototype:1}}',
    'data={{...record}}',
    'data={{name:readName()}}',
    'data={[1,,3]}',
    'onClick={() => run()}',
    'data={"x" + "y"}',
  ]) {
    assert.throws(() => renderWidget(`<Status ${prop} />`, components, new Map()), Error, prop)
  }
})

test('all JSON props share a single size budget and depth limit', () => {
  const array = (count: number) => JSON.stringify(Array(count).fill(0))
  const pair = (count: number) => `<Status a='${array(499)}' b='${array(count)}' />`
  assert.doesNotThrow(() => widgetInputs(pair(499)))
  assert.throws(() => widgetInputs(pair(500)))
  assert.throws(() => widgetInputs(`<Status data='[[[[[[[[[0]]]]]]]]]' />`))
  assert.throws(() => widgetInputs(`<Status text="${'a'.repeat(20_000)}" />`))
})

test('frame props round-trip as inert JSON and only the prepared script gets a fresh CSP nonce', () => {
  const input = { title: '</ScRiPt><script>untrusted</script>', note: '하나 & 둘\n<그림>' }
  const script = 'const label = "</SCRIPT>"'
  const frame = runtime.frameSource(script, JSON.stringify(input))
  const scripts = [...frame.matchAll(/<script ([^>]+)>([\s\S]*?)<\/script>/gi)]
  assert.equal(scripts.length, 2)
  assert.equal(frame.match(/<\/script>/gi)?.length, 2)
  assert.match(scripts[0][1], /type="application\/json"/)
  assert.match(scripts[0][1], /id="inputs"/)
  assert.doesNotMatch(scripts[0][2], /</)
  assert.deepEqual(JSON.parse(scripts[0][2]), input)
  assert.doesNotMatch(scripts[1][2], /untrusted|<\/script/i)
  assert.match(scripts[1][2], /const label/)
  const nonce = scripts[1][1].match(/nonce="([^"]+)"/)?.[1]
  assert.ok(nonce)
  const policy = frame.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1]
  assert.ok(policy)
  const rules = policy.split(';').map((rule) => rule.trim())
  for (const rule of [
    "default-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    'img-src data:',
    `script-src 'nonce-${nonce}'`,
  ]) {
    assert.ok(rules.includes(rule), rule)
  }
  assert.doesNotMatch(policy, /unsafe-eval|https?:|\*/)
  assert.ok(!runtime.frameSource(script, JSON.stringify(input)).includes(nonce))
})

test('a running widget changes image visibility only on instructions from its parent', () => {
  const input = JSON.stringify({ location: '정거장' })
  const doc = runtime.frameSource('widget.count++', input)
  assert.match(doc, /정거장/)
  assert.match(doc, /html:not\(\[data-show-images\]\) img\s*\{\s*display:none!important/)
  const script = doc.match(/<script nonce="[^"]+">([\s\S]*?)<\/script>/)![1]
  const parent = {}
  const widget = { count: 0 }
  let visible = false
  let receive!: (event: { source: object; data: object }) => void
  runInNewContext(script, {
    parent,
    widget,
    window: {
      addEventListener(type: string, listener: typeof receive) {
        assert.equal(type, 'message')
        receive = listener
      },
    },
    document: {
      documentElement: {
        toggleAttribute(name: string, value: boolean) {
          assert.equal(name, 'data-show-images')
          visible = value
        },
      },
    },
  })
  const show = { kind: 'image-visibility', visible: true }
  receive({ source: {}, data: show })
  receive({ source: parent, data: { kind: 'image', visible: true } })
  receive({ source: parent, data: { ...show, visible: 'false' } })
  assert.equal(visible, false)
  for (const value of [true, false, true]) {
    receive({ source: parent, data: { ...show, visible: value } })
    assert.equal(visible, value)
    assert.equal(widget.count, 1)
  }
})

test('the image preference never changes a prepared widget document or removes an Asset frame', () => {
  const render = (name: string, showMessageImages: boolean) => {
    const markup = renderToStaticMarkup(
      createElement(runtime.ReactWidget, {
        name,
        script: 'void 0',
        inputs: new Map([['room', 'A']]),
        images: [],
        showMessageImages,
      }),
    )
    const frame = markup.match(/<iframe [^>]+>/)?.[0]
    assert.ok(frame)
    if (name === 'Asset') assert.equal(markup.includes(' hidden='), !showMessageImages)
    // Separate server renders necessarily have different CSP nonces.
    return frame.replaceAll(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, 'nonce')
  }
  for (const name of ['Guidance', 'Status', 'Asset']) assert.equal(render(name, true), render(name, false))
})

test('the opaque React iframe receives the chat name only as a Guidance default', () => {
  const render = (name: string, user?: string) =>
    renderToStaticMarkup(
      createElement(
        runtime.WidgetChat.Provider,
        { value: { user: '채팅이름', send: assert.fail } },
        createElement(runtime.ReactWidget, {
          script: 'void 0',
          name,
          inputs: new Map(user ? [['user', user]] : []),
          images: [],
        }),
      ),
    )
  const frame = render('Guidance')
  assert.match(frame, /<iframe /)
  assert.match(frame, /sandbox="allow-scripts"/)
  assert.match(frame, /referrerPolicy="no-referrer"/i)
  assert.match(frame, /채팅이름/)
  assert.match(render('Guidance', '지정이름'), /지정이름/)
  assert.doesNotMatch(render('Guidance', '지정이름'), /채팅이름/)
  assert.doesNotMatch(render('Status'), /채팅이름/)
})

test('widget image references map to gallery keys, never arbitrary remote or local files', () => {
  const url = 'https://example.invalid/images/C001/001/001.webp'
  assert.equal(runtime.galleryKey(url), 'C001_001_001')
  assert.equal(runtime.galleryKey('/bg/012.webp'), 'bg_012')
  assert.equal(runtime.galleryKey('/C001/001/001.avif'), 'C001_001_001')
  assert.equal(runtime.galleryKey('/bg/012.avif'), 'bg_012')
  assert.equal(runtime.galleryKey('asset:배경-낮_1'), '배경-낮_1')
  for (const source of [
    undefined,
    3,
    {},
    'asset:../x',
    'asset:',
    'asset:' + 'a'.repeat(101),
    '/uploads/a.webp',
    '/C001/01/001.webp',
    '/bg/123.png',
    url + '?x=1',
    url + '/extra',
  ]) {
    assert.equal(runtime.galleryKey(source), undefined)
  }
  const local = { id: 'a', name: 'C001_001_001', url: '/uploads/example.webp' }
  const key = 'asset:' + runtime.galleryKey(url)
  assert.equal(rich.resolveLocalImage(key, [local]), local)
  const avif = { ...local, url: '/uploads/smile.avif' }
  assert.equal(rich.resolveLocalImage(key, [avif]), avif)
  const aliases = [{ path: '표정/미소.png', url: avif.url }]
  assert.equal(rich.resolveLocalImage('/images/표정/미소.png', [], aliases)?.url, avif.url)
  assert.equal(rich.resolveLocalImage(avif.url, [avif]), undefined)
  assert.equal(rich.resolveLocalImage(key, [{ ...avif, url: '/art/smile.avif' }]), undefined)
  assert.equal(rich.resolveLocalImage(key, [{ ...local, url }]), undefined)
  assert.equal(rich.resolveLocalImage(key, []), undefined)
})

test('the widget bridge sends AVIF only to compatible frames, never fetching a supplied URL', async (t) => {
  const local = { id: 'one', name: 'bg_012', url: '/uploads/scene.avif' }
  let mime = 'image/avif'
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, local.url)
    assert.equal(init.redirect, 'error')
    return new Response('frame', { headers: { 'Content-Type': mime } })
  })
  let closed = false
  const browser = {
    FileReader: class {
      result = ''
      onload = () => {}
      readAsDataURL(file: Blob) {
        this.result = 'data:' + file.type + ';base64,ZnJhbWU='
        this.onload()
      }
    },
    createImageBitmap: async () => ({ width: 40, height: 30, close: () => (closed = true) }),
    document: {
      createElement: () => ({
        getContext: () => ({ drawImage() {} }),
        toBlob: (done: (data: Blob) => void, type: string) => done(new Blob(['frame'], { type })),
      }),
    },
  }
  for (const key of Object.keys(browser)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key)
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous)
      else Reflect.deleteProperty(globalThis, key)
    })
  }
  Object.assign(globalThis, browser)
  const load = runtime.readWidgetImage
  assert.equal(
    await load([{ ...local, url: 'https://media.invalid/scene.avif' }], '/bg/012.avif', true),
    undefined,
  )
  assert.equal(fetch.mock.callCount(), 0)
  assert.equal(await load([local], '/bg/012.avif', true), 'data:image/avif;base64,ZnJhbWU=')
  assert.equal(closed, false)
  assert.equal(await load([local], '/bg/012.webp', false), 'data:image/webp;base64,ZnJhbWU=')
  assert.equal(closed, true)
  mime = 'image/svg+xml'
  assert.equal(await load([local], '/bg/012.avif', true), undefined)
})

test('a prepared script is reused only for the same work, component name and exact code', async (t) => {
  const key = await widgetKey('work', status)
  assert.match(key, /^[a-f0-9]{64}$/)
  const path = '/api/widgets/' + key
  const requests: string[] = []
  t.mock.method(globalThis, 'fetch', async (url: string) => {
    requests.push(url)
    return Response.json({ script: url === path ? 'void 0' : null })
  })
  const load = runtime.preparedScript
  assert.deepEqual(await Promise.all([load('work', status), load('work', { ...status })]), [
    'void 0',
    'void 0',
  ])
  assert.deepEqual(requests, [path])
  assert.equal(await load('other', status), null)
  assert.equal(await load('work', { ...status, name: 'Other' }), null)
  assert.equal(await load('work', { ...status, code: status.code + ' ' }), null)
  assert.equal(new Set(requests).size, 4)
  assert.equal(await load('work', { ...status, description: '요약' }), 'void 0')
  assert.equal(requests.length, 4)
})

test('a failed script request leaves the read-only component fallback available', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new Error('offline')
  })
  assert.equal(await runtime.preparedScript('offline', status), null)
  const result = renderWidget(card, components, new Map())
  assert.equal(result.kind, 'summary')
  assert.deepEqual(result.props.get('data'), data)
})

test('recovers only a missing final quote around complete, isolated JSON widget data', () => {
  const line = `<Status data='{"items":["기록"]} />`
  const actual = rich.richBlocks('장면\n\n' + line + '\n\n다음', components)
  assert.equal(actual[1].jsx, `<Status data='{"items":["기록"]}' />`)
  assert.match(actual[2].html!, /다음/)
  for (const invalid of [
    `<Status data='{"x":run()} />`,
    `<Status data='{"items":[]} onclick={run()} />`,
    `<Status data='{"items":[]} /`,
    `<Unknown data='{"items":[]} />`,
    line + ' 더 읽기',
    '`' + line + '`',
  ]) {
    assert.equal(
      rich.richBlocks(invalid, components).some((part) => part.jsx),
      false,
    )
  }
})

test('Status accepts a missing final array bracket or trailing comma and still checks the result', () => {
  const props = (data: string) => widgetInputs(`<Status data='${data}' />`).props.get('data')
  assert.deepEqual(props('{"relations":[["이름"]}'), { relations: [['이름']] })
  assert.deepEqual(props('{"relations":[["이름"]],}'), { relations: [['이름']] })
  assert.deepEqual(props('{"relations":[["이름"]]}'), { relations: [['이름']] })
  assert.equal(props('{"bad":run(),}'), '{"bad":run(),}')
  assert.throws(() => props('{"__proto__":[[]}'))
})
