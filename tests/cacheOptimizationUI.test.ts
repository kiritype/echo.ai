import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { Store } from '../server/storage/store.ts'
import { seeds } from '../server/storage/seeds.ts'
import { cacheOptimizationOption } from '../shared/models/cacheOptimization.ts'
import { bundledReference } from '../shared/models/reference.ts'
import { searchChatPatch } from '../shared/models/searchChat.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import type { Prefs, Settings } from '../shared/types.ts'
import { sessionDraft } from '../src/chat/session/sessionDraft.ts'

async function renderer(t: TestContext) {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  return vite
}

test('official cache optimization needs the lab, a separate room choice and an eligible route', async (t) => {
  const vite = await renderer(t)
  const { InputCache } = await vite.ssrLoadModule('/src/chat/session/InputCache.tsx')
  const { SettingsScope } = await vite.ssrLoadModule('/src/chat/session/SettingsScope.tsx')
  const { setPreference, t: message } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = seeds[0]
  store.saveBot(bot)
  const room = store.start(bot)
  const chat = {
    ...store.settings.chat,
    connectionId: 'vertex',
    baseUrl: vertexUrl('echo-example', 'global'),
    provider: 'vertex' as const,
    model: 'gemini-4-carbon',
  }
  const normal = { ...store.settings, chat }
  const asOf = bundledReference.asOf
  const featureCatalog = {
    revision: bundledReference.revision + 1,
    asOf,
    flex: [],
    cacheOptimization: [{ model: chat.model, verifiedAt: asOf }],
  }
  const trial = { ...normal, labs: { cacheOptimization: true }, featureCatalog }
  const choice = cacheOptimizationOption(trial)
  assert.ok(choice)
  const on = { ...room.prefs, cacheOptimization: choice }
  const search = { ...on, ...searchChatPatch(chat, true) }
  function render(settings: Settings, prefs: Prefs = room.prefs) {
    return renderToStaticMarkup(createElement(InputCache, { prefs, settings, edit: assert.fail }))
  }
  function scope(prefs: Prefs) {
    const props = { bot, settings: trial, defaults: normal, prefs, link: () => null }
    const html = renderToStaticMarkup(createElement(SettingsScope, props))
    return html.match(/data-scope-jump="cache".*?<\/button>/)?.[0] ?? ''
  }
  assert.doesNotMatch(render(normal, on), /role="switch"/)
  assert.doesNotMatch(render({ ...normal, featureCatalog }, on), /role="switch"/)
  assert.doesNotMatch(
    render({ ...trial, featureCatalog: { ...featureCatalog, cacheOptimization: [] } }, on),
    /role="switch"/,
  )
  assert.match(render({ ...normal, labs: trial.labs }, on), /checked=""/)
  const other = { ...trial, chat: { ...chat, connectionId: 'other' } }
  assert.doesNotMatch(render(other, on), /checked=""/)
  assert.match(render(other, on), /data-scope-source="inactive"/)
  const regional = { ...chat, baseUrl: vertexUrl('echo-example', 'us-central1') }
  assert.doesNotMatch(render({ ...trial, chat: regional }, on), /role="switch"/)
  assert.match(render({ ...trial, chat: { ...chat, provider: 'google' } }, on), /새 캐시 쓰기 끄기/)
  for (const locale of ['ko', 'en', 'ja']) {
    setPreference(locale)
    const off = render(trial)
    assert.doesNotMatch(off, /시험 기능/)
    assert.ok(off.includes(message('session.cache.optimization')))
    assert.doesNotMatch(off, /checked=""|disabled=""/)
    assert.match(render(trial, on), /checked=""/)
    const paused = render(trial, search)
    assert.match(paused, /disabled=""/)
    assert.doesNotMatch(paused, /checked=""/)
    assert.ok(paused.includes(message('session.cache.resumeAfterSearch')))
    assert.ok(scope(on).includes(message('common.enabled')))
    assert.ok(scope(search).includes(message('session.cache.searchPaused')))
  }
  const draft = sessionDraft(room, undefined, { cacheOptimization: choice })
  assert.deepEqual(draft?.prefs.cacheOptimization, choice)
  assert.equal(sessionDraft(room, draft, { cacheOptimization: undefined }), undefined)
  const cleared = sessionDraft({ ...room, prefs: on }, undefined, { cacheOptimization: undefined })
  assert.ok(cleared)
  assert.ok(!JSON.stringify(cleared.prefs).includes('cacheOptimization'))
})

test('the preview preserves both system slices and original role order, and totals separate the modes', async (t) => {
  const vite = await renderer(t)
  const { PreviewMessages } = await vite.ssrLoadModule('/src/chat/context/ContextPreview.tsx')
  const { ReceiptDetails } = await vite.ssrLoadModule('/src/chat/context/TokenReceipts.tsx')
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  setPreference('ko')
  const fixed = '작품 🪶'
  const turn = '\n\n이번 답변'
  const system = fixed + turn
  const messages = [
    { role: 'user', content: '이전 입력' },
    { role: 'assistant', content: '이전 응답' },
    { role: 'user', content: '현재 입력' },
  ]
  const optimized = { cacheOptimization: 'interactions' }
  const preview = (route: object, count = messages.length) => {
    const spec = { system, messages: messages.slice(0, count), route, cachePrefixLength: fixed.length }
    const html = renderToStaticMarkup(createElement(PreviewMessages, { spec, userName: 'U', botTitle: 'M' }))
    // The HTML parser drops a single leading LF in <pre>. React emits one to compensate.
    return [...html.matchAll(/<pre class="panel">([^<]*)<\/pre>/g)].map((m) => m[1].replace(/^\n/, ''))
  }
  assert.deepEqual(preview({}), [system, '이전 입력', '이전 응답', '현재 입력'])
  assert.deepEqual(preview(optimized), [fixed, '이전 입력', '이전 응답', turn, '현재 입력'])
  assert.deepEqual(preview(optimized, 0), [fixed, turn])
  assert.deepEqual(preview(optimized, 2), [fixed, '이전 입력', '이전 응답', turn])
  const plain = { kind: 'chat', provider: 'vertex', model: 'gemini-4-carbon', maxTokens: 512, usage: {} }
  const trial = { ...plain, ...optimized }
  const render = (...entries: object[]) => renderToStaticMarkup(createElement(ReceiptDetails, { entries }))
  assert.doesNotMatch(render(plain), /Interactions API/)
  assert.match(render(trial), /Interactions API/)
  assert.match(render(trial), /입력 캐시 사용량 미제공/)
  const both = render(plain, trial)
  assert.equal(both.match(/class="receipt-model"/g)?.length, 2)
  assert.equal(both.match(/Interactions API/g)?.length, 1)
  assert.match(both.split('Interactions API')[1], /입력 캐시 사용량 미제공/)
})
