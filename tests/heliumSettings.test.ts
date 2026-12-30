import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { costDisplay } from '../shared/models/costDisplay.ts'
import { cacheModels, priceLabel } from '../shared/models/modelCatalog.ts'
import { verifiedFlex } from './flexFixture.ts'
import { defaultPrompts, type Settings } from '../shared/types.ts'
import { bundledReference } from '../shared/models/reference.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'

async function renderer(t: TestContext) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { ModelAssignments } = await vite.ssrLoadModule('/src/settings/models/ModelAssignments.tsx')
  const { RoomReasoning } = await vite.ssrLoadModule('/src/chat/session/RoomReasoning.tsx')
  const { useCatalogs } = await vite.ssrLoadModule('/src/settings/models/ModelConnections.tsx')
  return { ModelAssignments, RoomReasoning, useCatalogs }
}

const connection = { id: 'studio', name: 'Studio', provider: 'google' as const, baseUrl: '', apiKey: '' }

function settingsFor(model: string) {
  const route = { provider: connection.provider, connectionId: connection.id, model }
  const chat = { ...route, baseUrl: '', apiKey: '', temperature: 1, maxTokens: 8000 }
  return {
    connections: [connection],
    chat,
    memory: { ...chat, reasoningEffort: 'xhigh' as const },
    separate: true,
    contextSize: 16384,
    memorySize: 8192,
    interval: 1,
  }
}

test('AI Studio Helium shows five levels for chat, memory and room overrides without a catalog', async (t) => {
  const { ModelAssignments, RoomReasoning } = await renderer(t)
  const registry = { catalogs: {}, canInspect: () => true }
  const labels = ['최소', '낮음', '보통', '높음', '매우 높음']
  for (const model of ['gemini-helium', 'gemini-4-helium']) {
    const draft = settingsFor(model)
    const html = renderToStaticMarkup(createElement(ModelAssignments, { draft, saved: draft, registry }))
    assert.match(html, /추론 5단계 · 모델 ID 기준/)
    const fields = [...html.matchAll(/<select aria-label="([^"]+) 추론 강도"[^>]*>(.*?)<\/select>/g)]
    assert.deepEqual(
      fields.map(([, role]) => role),
      ['대화 생성', '기억·관계'],
    )
    for (const [, , options] of fields) {
      assert.deepEqual(
        [...options.matchAll(/<option[^>]*>([^<]+)</g)].map(([, label]) => label),
        ['제공자 기본값', ...labels],
      )
    }
    assert.match(fields[0][2], /selected="">제공자 기본값/)
    assert.match(fields[1][2], /selected="">매우 높음/)

    const settings = { ...draft, chat: { ...draft.chat, reasoningEffort: 'low' } }
    const prefs = {
      reasoning: { provider: connection.provider, connectionId: connection.id, model, level: 'minimal' },
    }
    const room = renderToStaticMarkup(createElement(RoomReasoning, { settings, prefs }))
    assert.match(room, /모델 기본값 · 낮음/)
    assert.match(room, /aria-pressed="true">최소/)
    assert.deepEqual(
      [...room.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, label]) => label),
      ['모델 기본값', ...labels],
    )
  }
})

test('AI Studio thinking status distinguishes API support from configurable levels', async (t) => {
  const { ModelAssignments, RoomReasoning } = await renderer(t)
  for (const [model, thinking, status, hasLevels] of [
    ['gemini-helium', true, '추론 지원 · 5단계', true],
    ['gemini-4-helium', false, '추론 미지원', false],
    ['models/gemini-helium', false, '추론 미지원', false],
    ['gemini-future', true, '추론 지원 · 제공자 기본값', false],
    ['gemini-future', undefined, '추론 지원 미확인', false],
  ] as const) {
    // A fresh lookup can change the capability even while a previous value is still saved.
    const id = model.replace(/^models\//, '')
    const draft = {
      ...settingsFor(model),
      separate: false,
      modelCatalog:
        thinking === undefined
          ? []
          : [{ connectionId: connection.id, model: id, info: { thinking: !thinking } }],
    }
    const info = { thinking }
    const registry = { catalogs: { studio: { options: [{ id, info }] } }, canInspect: () => true }
    const html = renderToStaticMarkup(createElement(ModelAssignments, { draft, saved: draft, registry }))
    const [picker, detail] = html.split('class="pick-advanced"')
    const settings = { ...draft, modelCatalog: [{ connectionId: connection.id, model: id, info }] }
    const room = renderToStaticMarkup(createElement(RoomReasoning, { settings, prefs: {} }))
    assert.ok(picker.includes(status), model + ' ' + status)
    assert.ok(detail.includes(status), model + ' ' + status)
    assert.ok(detail.includes('value="' + model + '"'))
    assert.equal(detail.includes('aria-label="대화 생성 추론 강도"'), hasLevels)
    assert.equal(room.includes('aria-label="추론 강도"'), hasLevels)
    if (!hasLevels) assert.ok(room.includes(status), model + ' ' + status)
  }
})

const version = { revision: bundledReference.revision + 1, asOf: '2026-12-23' }

test('refreshed levels and prices show their source once and respect provider support', async (t) => {
  const { ModelAssignments } = await renderer(t)
  const id = 'gemini-future'
  const draft = { ...settingsFor(id), separate: false }
  const reference = { ...version, levels: ['low', 'high'], rates: { input: 1.23, output: 4.56 } }
  for (const [source, label, thinking] of [
    ['remote', '원격 확인', true],
    ['saved', '저장본 사용', false],
    ['builtin', '내장본 사용', true],
  ] as const) {
    const options = [{ id, info: { thinking, reference } }]
    const studio = { options, reference: { ...version, source } }
    const registry = { catalogs: { studio }, canInspect: () => true }
    const html = renderToStaticMarkup(createElement(ModelAssignments, { draft, saved: draft, registry }))
    assert.equal(html.split('추론 강도·가격표').length, 2)
    assert.ok(html.includes(label + ' · 2026-12-23 기준 · 버전 ' + version.revision))
    assert.ok(html.includes(priceLabel(reference.rates, costDisplay().money)))
    assert.ok(html.includes(thinking ? '추론 지원 · 2단계' : '추론 미지원'))
    assert.equal(html.includes('aria-label="대화 생성 추론 강도"'), thinking)
  }
})

test('Labs distinguishes a connected unpriced model, a provider denial and an unconnected grant after refresh', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { LabsPanel } = await vite.ssrLoadModule('/src/settings/labs/LabsPanel.tsx')
  const settings: Settings = {
    ...defaultPrompts,
    userName: '',
    persona: '',
    ...settingsFor('other'),
    ...verifiedFlex(
      { provider: 'google', model: 'unpriced' },
      { provider: 'google', model: 'withdrawn' },
      { provider: 'openai', model: 'unconnected' },
    ),
  }
  settings.modelCatalog = cacheModels(settings, {
    studio: {
      options: [
        { id: 'unpriced' },
        {
          id: 'withdrawn',
          info: { flex: { provider: 'google', supported: false, checkedAt: bundledReference.asOf } },
        },
      ],
    },
  })
  const page = renderToStaticMarkup(createElement(LabsPanel, { draft: settings }))
  assert.match(page, /unpriced<\/bdi>.*?연결됨/)
  assert.match(page, /unconnected/)
  assert.doesNotMatch(page, /withdrawn/)
  assert.match(page, /지원 모델 2개/)
})

test('model picker does not advertise Flex from a live price without Labs and a verified route', async (t) => {
  const { ModelAssignments } = await renderer(t)
  const id = 'gemini-4-carbon'
  const info = {
    flex: { provider: 'google', supported: true, checkedAt: '2026-12-29', rates: { input: 1, output: 2 } },
  }
  const registry = { catalogs: { studio: { options: [{ id, info }] } }, canInspect: () => true }
  function render(enabled: boolean, model: string) {
    const asOf = bundledReference.asOf
    const featureCatalog = {
      revision: version.revision,
      asOf,
      flex: [{ provider: 'google', model, verifiedAt: asOf }],
      cacheOptimization: [],
    }
    const draft = { ...settingsFor(id), separate: false, labs: { flex: enabled }, featureCatalog }
    return renderToStaticMarkup(createElement(ModelAssignments, { draft, saved: draft, registry }))
  }
  assert.doesNotMatch(render(false, id), /Flex 지원|flex-rate/)
  assert.doesNotMatch(render(true, id + '-preview'), /Flex 지원|flex-rate/)
  assert.match(render(true, id), /Flex 지원/)
})

test('a refresh supplies Labs with the full catalog even when no listed model has metadata', async (t) => {
  const { useCatalogs } = await renderer(t)
  const asOf = bundledReference.asOf
  const features = {
    revision: version.revision,
    asOf,
    flex: [{ provider: 'openrouter', model: 'example/model', verifiedAt: asOf }],
    cacheOptimization: [],
  }
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      reference: { ...version, asOf, source: 'remote', features },
      options: [{ id: 'example/other' }],
    }),
  )
  for (const provider of ['google', 'openrouter', 'custom']) {
    const item = { ...connection, provider }
    const draft = { ...settingsFor('example/other'), connections: [item] }
    const refreshed = t.mock.fn()
    let pending: Promise<unknown> | undefined
    function Probe() {
      const registry = useCatalogs(() => true, draft, refreshed)
      pending ??= registry.inspect(item)
      return null
    }
    renderToStaticMarkup(createElement(Probe))
    await pending
    assert.deepEqual(
      refreshed.mock.calls.map((c) => c.arguments),
      provider === 'custom' ? [] : [[features]],
    )
  }
})

test('reference-only refresh blocks saving while pending and enables applying the result', async (t) => {
  const { useCatalogs } = await renderer(t)
  t.mock.method(globalThis, 'fetch', async (path: string, init: RequestInit) => {
    assert.equal(path, '/api/models')
    const { inspect, config } = JSON.parse(String(init.body))
    assert.equal(inspect, true)
    const data =
      config.provider === 'google' ? { levels: ['low', 'high'] } : { rates: { input: 1, output: 2 } }
    return Response.json({
      reference: { ...version, source: 'remote' },
      options: [{ id: 'future', info: { reference: { ...version, ...data } } }],
    })
  })
  for (const [provider, baseUrl, supported] of [
    ['google', '', true],
    ['anthropic', 'https://api.anthropic.com/v1', true],
    ['vertex', vertexUrl('example-project', 'global'), true],
    ['vertex', vertexUrl('example-project', 'us-central1'), true],
    ['openai', 'https://api.openai.com/v1', true],
    ['openai', 'https://example.org/v1', false],
  ] as const) {
    const item = { ...connection, provider, baseUrl }
    const draft = { ...settingsFor('future'), connections: [item] }
    const refreshed = t.mock.fn()
    let pending: Promise<unknown> | undefined
    function Probe() {
      const registry = useCatalogs(() => true, draft, refreshed)
      pending ??= registry.inspect(item)
      return String(registry.loadingPrices)
    }
    assert.equal(renderToStaticMarkup(createElement(Probe)), String(supported), provider)
    assert.ok(await pending)
    assert.equal(refreshed.mock.callCount(), Number(supported), provider)
  }
})
