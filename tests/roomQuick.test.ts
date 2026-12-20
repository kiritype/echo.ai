import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { flexTarget } from '../shared/models/serviceTier.ts'
import type { ModelConfig, Prefs } from '../shared/types.ts'

test('room shortcuts use saved settings, while quick controls preview independent room edits', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RoomQuick, RoomShortcuts } = await vite.ssrLoadModule('/src/chat/session/RoomQuick.tsx')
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
  function render(saved: Partial<Prefs>, draft = saved, route = chat, separate = true) {
    const settings = { chat: route, memory, separate }
    const room = { title: '예시', prefs: saved }
    const props = {
      room,
      settings,
      prefs: draft,
      edit() {},
      details() {},
      locked: false,
    }
    return {
      controls: renderToStaticMarkup(createElement(RoomQuick, props)),
      shortcuts: renderToStaticMarkup(createElement(RoomShortcuts, { room, settings, show() {} })),
    }
  }
  const draft = { searchChat: true, flex: { chat: flexTarget(chat) } }
  const preview = render({}, draft)
  assert.match(preview.shortcuts, /gemini-4-carbon · 일반/)
  assert.match(preview.shortcuts, /서치챗 꺼짐/)
  assert.match(preview.controls, /모델 배정 · 모든 방 공통/)
  assert.match(preview.controls, /기억 · gemini-3.8-flash/)
  const selected = [...preview.controls.matchAll(/aria-pressed="true">([^<]+)/g)].map((match) => match[1])
  assert.deepEqual(selected, ['Flex', '일반'])
  assert.match(preview.controls, /aria-label="서치챗"[^>]+checked/)
  assert.match(preview.controls, /일반 등급으로 자동 재시도하지 않습니다/)
  assert.match(preview.controls, /Flex와 함께 사용할 수 없으면/)
  const saved = render(draft, draft, chat, false)
  assert.match(saved.shortcuts, /gemini-4-carbon · Flex/)
  assert.match(saved.shortcuts, /서치챗 허용/)
  assert.match(saved.controls, /기억 · gemini-4-carbon/)
  const memoryOnly = render({ flex: { memory: flexTarget(memory) } })
  assert.match(memoryOnly.shortcuts, /gemini-4-carbon · 일반/)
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
  assert.match(stale, /gemini-4-carbon · 확인 필요/)
  const local = render(draft, draft, { ...chat, provider: 'lmstudio', model: 'local' }, false)
  assert.match(local.shortcuts, /local · 일반/)
  assert.match(local.shortcuts, /서치챗 꺼짐/)
  assert.doesNotMatch(local.controls, /처리 등급/)
  assert.match(local.controls, /다시 켜집니다/)
})
