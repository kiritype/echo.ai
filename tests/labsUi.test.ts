import { defaultMessage } from '../shared/i18n.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { labDefinitions, roomLabs } from '../labs/registry.ts'
import { Store } from '../server/storage/store.ts'
import { seeds } from '../server/storage/seeds.ts'
import { characterLabels } from '../shared/characters/characterNames.ts'
import { bundledReference } from '../shared/models/reference.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'

const asOf = bundledReference.asOf
const revision = bundledReference.revision + 1

async function labsUi(t: import('node:test').TestContext) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  return vite
}

async function labsPage(t: import('node:test').TestContext) {
  const vite = await labsUi(t)
  const { LabsPanel } = await vite.ssrLoadModule('/src/settings/labs/LabsPanel.tsx')
  return (draft: object) => renderToStaticMarkup(createElement(LabsPanel, { draft }))
}

async function supportedModels(t: import('node:test').TestContext) {
  const vite = await labsUi(t)
  const { SupportedModels } = await vite.ssrLoadModule('/src/settings/labs/SupportedModels.tsx')
  return (props: object) => renderToStaticMarkup(createElement(SupportedModels, props))
}

test('Labs separates official Flex support from receipts for each connection and model', async (t) => {
  const render = await supportedModels(t)
  const flex = ['basic', 'plus'].map((model) => ({ provider: 'openai', model, officialAt: asOf }))
  const connections = ['Personal', 'Project'].map((name) => ({
    id: 'private-' + name,
    name,
    provider: 'openai',
    baseUrl: '',
    apiKey: 'secret-' + name,
  }))
  const draft = {
    featureCatalog: { revision, asOf, cacheOptimization: [], flex },
    connections,
    modelCatalog: connections.map((c) => ({ connectionId: c.id, model: 'basic', info: {} })),
    labs: { flex: false },
  }
  const firstAt = new Date(2026, 5, 8, 10).getTime()
  const lastAt = new Date(2026, 7, 1, 23).getTime()
  const receipt = {
    feature: 'flex',
    model: 'basic',
    provider: 'openai',
    connectionId: connections[0].id,
    firstAt,
    lastAt,
  }
  const evidence = [
    receipt,
    { ...receipt, connectionId: connections[1].id, provider: 'google' },
    { ...receipt, connectionId: connections[1].id, feature: 'cacheOptimization' },
    { ...receipt, connectionId: 'deleted', model: 'plus' },
  ]
  const html = render({ draft, feature: 'flex', evidence })
  assert.match(html, /지원 모델 2개.*내 연결에서 확인 1개/s)
  assert.match(
    html,
    /basic.*Personal.*Flex 적용 확인.*최초.*2026\. 6\. 8\..*최근.*2026\. 8\. 1\..*Project.*미확인.*plus.*미확인/s,
  )
  assert.doesNotMatch(html, /private-|secret-|삭제|deleted/)
  assert.equal(html.match(/Flex 적용 확인/g)?.length, 1)
  const both = render({
    draft,
    feature: 'flex',
    evidence: [receipt, { ...receipt, connectionId: connections[1].id }],
  })
  assert.match(both, /내 연결에서 확인 1개/)
  assert.equal(both.match(/Flex 적용 확인/g)?.length, 2)
})

test('cache hits remain scoped to the saved global Vertex destination even in a settings draft', async (t) => {
  const render = await supportedModels(t)
  const model = 'gemini-4-example'
  const cacheOptimization = [{ model, officialAt: asOf }]
  const connections = ['alpha', 'beta'].map((id) => ({
    id,
    name: 'Studio',
    provider: 'vertex',
    baseUrl: vertexUrl('demo-' + id, 'global'),
    routeId: 'route-' + id,
  }))
  const draft = {
    featureCatalog: { revision, asOf, cacheOptimization, flex: [] },
    connections,
    modelCatalog: connections.map((c) => ({
      connectionId: c.id,
      model: 'publishers/google/models/' + model,
      info: {},
    })),
  }
  const receipt = {
    feature: 'cacheOptimization',
    model,
    provider: 'vertex',
    connectionId: 'alpha',
    firstAt: 100,
    lastAt: 200,
  }
  const props = { feature: 'cacheOptimization', evidence: [receipt], saved: draft }
  const html = render({ ...props, draft })
  assert.match(html, /내 연결에서 확인 1개.*Studio · 1.*적중 확인.*Studio · 2.*미확인/s)
  assert.doesNotMatch(html, /demo-alpha|demo-beta|route-alpha|Flex 적용 확인/)
  for (const replacement of [
    { baseUrl: vertexUrl('demo-other', 'global') },
    { baseUrl: vertexUrl('demo-alpha', 'us-central1') },
    { routeId: 'new-route' },
    { id: 'other' },
  ]) {
    const changed = render({
      ...props,
      draft: { ...draft, connections: [{ ...connections[0], ...replacement }] },
    })
    assert.doesNotMatch(changed, /적중 확인/)
    assert.match(changed, /내 연결에서 확인 0개/)
  }
})

test('loading or failing to read local receipts does not hide support or claim zero confirmations', async (t) => {
  const render = await supportedModels(t)
  const flex = [{ provider: 'google', model: 'try-it', officialAt: asOf }]
  const draft = { featureCatalog: { revision, asOf, cacheOptimization: [], flex } }
  const loading = render({ draft, feature: 'flex' })
  const failed = render({ draft, feature: 'flex', evidence: 'error' })
  for (const html of [loading, failed]) {
    assert.match(html, /지원 모델 1개.*try-it/s)
    assert.doesNotMatch(html, /내 연결에서 확인 0개|미확인/)
  }
  assert.match(loading, /확인 기록 불러오는 중/)
  assert.match(failed, /확인 기록을 불러오지 못했습니다.*다시 시도/s)
})

test('a long official list offers model search and puts confirmed and connected IDs first', async (t) => {
  const render = await supportedModels(t)
  const flex = Array.from({ length: 107 }, (_, index) => ({
    provider: 'openrouter',
    model: 'demo/' + index,
    officialAt: asOf,
  }))
  const draft = {
    featureCatalog: { revision, asOf, cacheOptimization: [], flex },
    connections: [{ id: 'router', provider: 'openrouter', baseUrl: '', name: 'OpenRouter' }],
    modelCatalog: [{ connectionId: 'router', model: 'demo/89', info: {} }],
  }
  const evidence = [
    {
      feature: 'flex',
      provider: 'openrouter',
      model: 'demo/106',
      connectionId: 'router',
      firstAt: 10,
      lastAt: 100,
    },
  ]
  const html = render({ draft, feature: 'flex', evidence })
  assert.match(html, /지원 모델 107개.*내 연결에서 확인 1개.*type="search".*모델 ID 검색/s)
  assert.match(html, /demo\/106<.*demo\/89<.*demo\/0</s)
  assert.equal(html.match(/<li>/g)?.length, 107)
})

test('Labs offers separate, initially off switches for cache optimization and Flex', async (t) => {
  const render = await labsPage(t)
  const enabled = (labs: object) => {
    const page = render({ labs })
    const switches = [...page.matchAll(/<input [^>]*role="switch"[^>]*>/g)].map(([field]) => field)
    return ['cacheOptimization', 'flex'].map((id) => {
      const field = switches.find((tag) => tag.includes('id="lab-' + id + '"'))
      assert.ok(field, id)
      return field.includes('checked=')
    })
  }
  assert.deepEqual(enabled({}), [false, false])
  assert.deepEqual(enabled({ carbonCache: true }), [false, false])
  assert.deepEqual(enabled({ cacheOptimization: true }), [true, false])
  assert.deepEqual(enabled({ flex: true }), [false, true])
})

test('disabled features still show their own collapsed catalog, date and empty state', async (t) => {
  const render = await labsPage(t)
  const featureCatalog = { revision, asOf, cacheOptimization: [], flex: [] }
  const html = render({ featureCatalog, connections: [] })
  const lists = [...html.matchAll(/<details([^>]*)>(.*?)<\/details>/gs)]
  assert.equal(lists.length, 2)
  for (const [, attributes, body] of lists) {
    assert.doesNotMatch(attributes, /\bopen\b/)
    assert.match(body, /<summary[^>]*>.*지원 모델 0개.*<\/summary>/s)
    assert.ok(body.includes('카탈로그 기준일 ' + asOf))
    assert.match(body, /현재 카탈로그에 지원 모델이 없습니다/)
    assert.doesNotMatch(body, /검증을 마친/)
  }
})

test('Labs groups exact model IDs by provider and identifies matches in local connections', async (t) => {
  const render = await labsPage(t)
  const verifiedAt = asOf
  const featureCatalog = {
    revision,
    asOf,
    cacheOptimization: [{ model: 'gemini-4-example', verifiedAt }],
    flex: [
      { provider: 'openai', model: 'test-basic', verifiedAt },
      { provider: 'openrouter', model: 'demo/test-basic', verifiedAt },
      { provider: 'google', model: 'test-basic', verifiedAt },
      { provider: 'openai', model: 'test-pro', verifiedAt },
    ],
  }
  const page = render({
    featureCatalog,
    labs: { flex: true },
    chat: {
      connectionId: 'v',
      provider: 'vertex',
      model: 'gemini-4-example',
      baseUrl: vertexUrl('demo-labs', 'global'),
    },
    connections: [
      { id: 'a', name: 'Demo', provider: 'openai', baseUrl: '' },
      { id: 'v', name: 'Global', provider: 'vertex', baseUrl: vertexUrl('demo-labs', 'global') },
    ],
    modelCatalog: [{ connectionId: 'a', model: 'test-basic', info: {} }],
  })
  const lists = [...page.matchAll(/<details[^>]*>(.*?)<\/details>/gs)].map((m) => m[1])
  const cache = lists.find((list) => list.includes('Vertex AI'))
  const flex = lists.find((list) => list.includes('OpenAI'))
  assert.ok(cache && flex)
  assert.match(cache, /지원 모델 1개.*Vertex AI.*글로벌.*gemini-4-example.*연결됨/s)
  assert.doesNotMatch(cache, /test-basic/)
  assert.match(flex, /지원 모델 4개/)
  assert.match(flex, /<h4>OpenAI \(2\)<\/h4>/)
  assert.match(flex, /<h4>OpenRouter \(1\)<\/h4>/)
  assert.match(flex, /<h4>Google AI Studio \(1\)<\/h4>/)
  assert.match(cache, /<h4>Vertex AI 글로벌 \(1\)<\/h4>/)
  assert.doesNotMatch(flex, /gemini-4-example/)
  assert.equal(flex.match(/OpenAI/g)?.length, 1)
  assert.match(flex, /OpenAI.*test-basic.*연결됨.*test-pro/s)
  assert.match(flex, /OpenRouter.*demo\/test-basic/s)
  assert.match(flex, /Google AI Studio.*test-basic/s)
  assert.equal(flex.match(/연결됨/g)?.length, 1)
})

test('the labs form groups every registered switch and labels its state and description', async (t) => {
  const render = await labsPage(t)
  const html = render({})
  assert.equal(html.match(/role="switch"/g)?.length, labDefinitions.length)
  assert.equal(html.match(/<h2>/g)?.length, new Set(labDefinitions.map((lab) => lab.category)).size)
  for (const { name, category, id, defaultEnabled } of labDefinitions) {
    const input = 'lab-' + id
    assert.ok(html.includes('<h2>' + defaultMessage(category) + '</h2>'))
    assert.ok(html.includes('<label for="' + input + '">' + defaultMessage(name) + '</label>'))
    assert.ok(html.includes('aria-describedby="' + input + '-hint"'))
    assert.ok(html.includes('id="' + input + '-hint"'))
    const checked = (page: string) => {
      const field = page.match(/<input [^>]+>/g)?.find((tag) => tag.includes('id="' + input + '"'))
      assert.ok(field)
      return field.includes('checked=')
    }
    assert.equal(checked(html), defaultEnabled)
    assert.equal(checked(render({ labs: { [id]: !defaultEnabled } })), !defaultEnabled)
  }
})

test('room settings show only the experiments with a room override', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SessionPanel } = await vite.ssrLoadModule('/src/chat/session/SessionPanel.tsx')
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = seeds[0]
  store.saveBot(bot)
  const room = store.start(bot)
  const html = renderToStaticMarkup(
    createElement(SessionPanel, { room, bot, active: 'general', settings: store.settings }),
  )
  assert.equal(html.includes('전체 설정 따르기'), roomLabs.length > 0)
  for (const { name, scope } of labDefinitions)
    assert.equal(html.includes(defaultMessage(name)), scope === 'room')
})

test('draft switches do not leak into the saved cast, including when loading legacy settings', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { LabProvider } = await vite.ssrLoadModule('/src/settings/labs/LabContext.tsx')
  const { LabsPanel } = await vite.ssrLoadModule('/src/settings/labs/LabsPanel.tsx')
  const { RoomCast } = await vite.ssrLoadModule('/src/chat/session/RoomCast.tsx')
  const characters = ['first', 'second'].map((id) => ({ id, name: '나래', avatar: '' }))
  const render = (settings: object, enabled: boolean) =>
    renderToStaticMarkup(
      createElement(
        LabProvider,
        { settings },
        createElement(LabsPanel, { draft: { labs: { namesakes: enabled } } }),
        createElement(RoomCast, { characters }),
      ),
    )
  const draftOn = render({ labs: { namesakes: false }, distinguishNamesakes: true }, true)
  const draftOff = render({ distinguishNamesakes: true }, false)
  assert.match(draftOn, /켜짐/)
  assert.match(draftOff, /꺼짐 · 기본값/)
  for (const label of characterLabels(characters).values()) {
    assert.ok(!draftOn.includes(label))
    assert.ok(draftOff.includes(label))
    assert.ok(render({ labs: { namesakes: true } }, true).includes(label))
  }
  assert.doesNotMatch(renderToStaticMarkup(createElement(RoomCast, { characters })), /나래 \[/)
})
