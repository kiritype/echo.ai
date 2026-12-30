import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { flexTarget } from '../shared/models/serviceTier.ts'
import { vertexUrl } from '../shared/models/vertexTarget.ts'
import type { CatalogEntry, ModelConfig, Prefs } from '../shared/types.ts'
import { verifiedFlex } from './flexFixture.ts'

test('room shortcuts point to the matching output controls and show saved values, not pending edits', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RoomShortcuts } = await vite.ssrLoadModule('/src/chat/session/RoomQuick.tsx')
  const { RoomTier } = await vite.ssrLoadModule('/src/chat/session/RoomTier.tsx')
  const { RoomSearchChat } = await vite.ssrLoadModule('/src/chat/session/RoomSearchChat.tsx')
  const chat: ModelConfig = {
    provider: 'google',
    connectionId: 'studio',
    model: 'gemini-4-carbon',
    baseUrl: '',
    apiKey: '',
    temperature: 0.8,
    maxTokens: 3000,
  }
  const memory = { ...chat, model: 'gemini-3.8-flash' }
  const features = verifiedFlex(
    { provider: 'google', model: chat.model },
    { provider: 'google', model: memory.model },
  )
  function render(
    saved: Partial<Prefs>,
    draft = saved,
    route = chat,
    separate = true,
    modelCatalog?: CatalogEntry[],
    options = features,
  ) {
    const settings = { chat: route, memory, separate, modelCatalog, ...options }
    const room = { title: '예시', prefs: saved }
    const props = { settings, prefs: draft, edit() {} }
    return {
      controls:
        renderToStaticMarkup(createElement(RoomTier, props)) +
        renderToStaticMarkup(createElement(RoomSearchChat, props)),
      shortcuts: renderToStaticMarkup(createElement(RoomShortcuts, { room, settings, show() {} })),
    }
  }
  const draft = { searchChat: true, flex: { chat: flexTarget(chat) } }
  const off = { ...features, labs: { flex: false } }
  assert.doesNotMatch(render({}, {}, chat, false, undefined, off).shortcuts, /data-target="tier"/)
  assert.match(render(draft, draft, chat, false, undefined, off).shortcuts, /처리 등급 · 확인 필요/)
  assert.doesNotMatch(render({}, {}, chat, false, undefined, verifiedFlex()).shortcuts, /data-target="tier"/)
  const savedMemory = { flex: { memory: flexTarget(memory) } }
  const reset = render(savedMemory, savedMemory, chat, true, undefined, off)
  assert.match(reset.shortcuts, /처리 등급 · 확인 필요/)
  assert.match(reset.controls, /기억·관계 처리 등급/)
  assert.doesNotMatch(reset.controls, /대화 처리 등급|>Flex<\/button>/)
  const preview = render({}, draft)
  assert.match(preview.shortcuts, /처리 등급 · 일반/)
  assert.match(preview.shortcuts, /data-target="tier"/)
  assert.match(preview.shortcuts, /data-target="searchChat"/)
  assert.doesNotMatch(preview.shortcuts, /gemini-4-carbon/)
  assert.match(preview.shortcuts, /서치챗 꺼짐/)
  assert.match(preview.controls, /data-option="tier"/)
  assert.match(preview.controls, /data-option="searchChat"/)
  assert.match(preview.controls, /gemini-3.8-flash/)
  const selected = [...preview.controls.matchAll(/aria-pressed="true">([^<]+)/g)].map((match) => match[1])
  assert.deepEqual(selected, ['Flex', '일반'])
  assert.match(preview.controls, /aria-label="서치챗"[^>]+checked/)
  assert.match(preview.controls, /일반 등급으로 자동 재시도하지 않습니다/)
  assert.match(preview.controls, /Flex와 함께 사용할 수 없으면/)
  const saved = render(draft, draft, chat, false)
  assert.match(saved.shortcuts, /처리 등급 · Flex/)
  assert.match(saved.shortcuts, /서치챗 허용/)
  assert.doesNotMatch(saved.controls, /gemini-3.8-flash/)
  const memoryOnly = render({ flex: { memory: flexTarget(memory) } })
  assert.match(memoryOnly.shortcuts, /처리 등급 · 일반/)
  assert.match(memoryOnly.controls, /기억 갱신이 끝나야/)
  const stale = renderToStaticMarkup(
    createElement(RoomShortcuts, {
      room: { prefs: draft },
      settings: {
        chat,
        modelCatalog: [{ ...chat, info: { flex: { provider: 'google', supported: false } } }],
      },
      show() {},
    }),
  )
  assert.match(stale, /처리 등급 · 확인 필요/)
  const local = render(draft, draft, { ...chat, provider: 'lmstudio', model: 'local' }, false)
  assert.doesNotMatch(local.shortcuts, /data-target="tier"/)
  assert.match(local.shortcuts, /서치챗 꺼짐/)
  assert.doesNotMatch(local.controls, /처리 등급/)
  assert.match(local.controls, /다시 켜집니다/)
  assert.equal(render({}, {}, { ...chat, provider: 'lmstudio', model: 'local' }, false).shortcuts, '')

  const vertex = {
    ...chat,
    provider: 'vertex' as const,
    connectionId: 'vtx',
    baseUrl: vertexUrl('echo-example', 'global'),
  }
  const optedIn = { vertexSearchChat: { connectionId: 'vtx', baseUrl: vertex.baseUrl } }
  const pending = render({ searchChat: true }, optedIn, vertex)
  assert.match(pending.shortcuts, /서치챗 꺼짐/)
  assert.match(pending.controls, /aria-label="서치챗"[^>]+checked/)
  const remote = { ...vertex, model: 'gemini-new-example' }
  const reference = {
    revision: 999,
    asOf: '2030-01-01',
    searchChat: { billing: 'query' as const, unitUsd: 0.01 },
  }
  const allowed = render(optedIn, optedIn, remote, true, [{ ...remote, info: { reference } }])
  assert.match(allowed.shortcuts, /서치챗 허용/)
  assert.match(allowed.controls, /aria-label="서치챗"[^>]+checked/)
  const revoked = render(optedIn, optedIn, vertex, true, [
    { ...vertex, info: { reference: { ...reference, searchChat: false } } },
  ])
  assert.match(revoked.shortcuts, /서치챗 꺼짐/)
  assert.match(revoked.controls, /aria-label="서치챗"[^>]+disabled/)
  assert.match(revoked.controls, /다시 켜집니다/)
  assert.doesNotMatch(revoked.controls, /aria-label="서치챗"[^>]+checked/)

  const router = { ...chat, provider: 'openrouter' as const, connectionId: 'router' }
  const search = { openRouterSearchChat: { connectionId: 'router', engine: 'perplexity' as const } }
  assert.match(render({}, search, router).shortcuts, /서치챗 꺼짐/)
  assert.match(render(search, search, router).shortcuts, /서치챗 허용/)
  const legacy = render(search, search, { ...router, model: router.model + ':online' })
  assert.match(legacy.shortcuts, /:online/)
  assert.doesNotMatch(legacy.shortcuts, /서치챗 꺼짐|서치챗 허용/)
  const dormant = render(search, search, { ...chat, provider: 'lmstudio', model: 'local' })
  assert.match(dormant.shortcuts, /서치챗 꺼짐/)
  assert.match(dormant.controls, /다시 켜집니다/)
})
