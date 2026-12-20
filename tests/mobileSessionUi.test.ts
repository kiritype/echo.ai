import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { SessionTab } from '../src/chat/session/SessionPanel.tsx'

test('paired mobile chat shares work, vault, model and room controls without credential inputs', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SessionPanel } = await vite.ssrLoadModule('/src/chat/session/SessionPanel.tsx')
  const { RoomCast } = await vite.ssrLoadModule('/src/chat/session/RoomCast.tsx')
  const { ChatHeader } = await vite.ssrLoadModule('/src/chat/ChatHeader.tsx')
  const { RoomNameEditor } = await vite.ssrLoadModule('/src/chat/session/RoomNameEditor.tsx')
  const { Composer } = await vite.ssrLoadModule('/src/chat/Composer.tsx')
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = seeds[0]
  store.saveBot(bot)
  const room = store.start(bot)
  const route = { model: 'sample', connectionId: 'active' }
  room.prefs.inputLimit = { ...route, tokens: 4096 }
  room.prefs.avatar = '/art/moon.webp'
  const connection = {
    id: route.connectionId,
    name: '저장된 연결',
    provider: 'openai',
    apiKey: 'test-mask',
    baseUrl: 'https://external.invalid',
  }
  const phone = {
    ...store.settings,
    connections: [connection],
    chat: { ...store.settings.chat, ...connection, ...route },
    memory: { ...store.settings.memory, ...connection, ...route },
    modelCatalog: [{ ...route, info: { maxInput: 8192, maxOutput: 2048 } }],
  }
  const renderHeader = (locked: boolean) =>
    renderToStaticMarkup(
      createElement(ChatHeader, {
        title: '두 번째 세션',
        locked,
        drawer: {},
        cast: { onCount: 1, total: 2 },
      }),
    )
  const header = renderHeader(false)
  assert.match(header, /title="채팅방 설정"/)
  assert.match(header, /title="등장인물"/)
  assert.match(header, /두 번째 세션<\/button><button[^>]*aria-label="세션 이름 변경"/)
  assert.doesNotMatch(header, /작품 편집|aria-label="세션 이름 변경"[^>]*disabled/)
  assert.match(renderHeader(true), /aria-label="세션 이름 변경"[^>]*disabled/)
  const renderName = (locked: boolean) =>
    renderToStaticMarkup(createElement(RoomNameEditor, { room: { ...room, title: '두 번째 세션' }, locked }))
  const name = renderName(false)
  assert.match(name, /<input[^>]*aria-label="세션 이름"[^>]*maxLength="100"[^>]*value="두 번째 세션"/i)
  assert.match(name, />저장<\/button>.*>취소<\/button>/)
  assert.match(renderName(true), /disabled[^>]*>저장<\/button>/)
  assert.match(header, /popovertarget="echo-navigation"/i)
  assert.match(header, /title="이 방의 설정 열기"/)
  const menu = renderToStaticMarkup(
    createElement(Composer, {
      room,
      remote: true,
      settings: phone,
      draft: { input: '', popup: 'plus' },
      drawer: {},
      progress: {},
    }),
  )
  assert.match(menu, /채팅방 설정/)
  assert.match(menu, /등장인물/)
  assert.match(menu, /기억 관리/)
  assert.match(menu, /관계도/)
  assert.match(menu, /작품 편집/)
  assert.match(menu, /대화 내보내기/)
  assert.match(menu, /대화 모델 빠른 전환/)
  assert.match(menu, /방 설정 열기/)
  assert.match(menu, /현재 장면/)
  assert.match(menu, /서치챗 꺼짐/)
  assert.match(menu, /저장된 연결/)
  assert.doesNotMatch(menu, /test-mask|API 키|type="password"/)
  for (const remote of [true, false]) {
    for (const phase of ['sending', 'answer', 'ready']) {
      const generating = phase !== 'ready'
      const composer = renderToStaticMarkup(
        createElement(Composer, {
          room,
          remote,
          settings: phone,
          draft: { input: '메시지' },
          drawer: {},
          busy: generating,
          progress: {
            sending: phase === 'sending',
            activeJob: phase === 'answer' ? { kind: 'send', stage: 'answer' } : undefined,
          },
        }),
      )
      assert.equal(/<textarea[^>]*disabled/.test(composer), generating)
    }
  }
  function render(active: SessionTab) {
    const cast = createElement(RoomCast, {
      characters: [{ id: 'guest', name: '나래' }],
      edit: () => {},
    })
    return renderToStaticMarkup(
      createElement(SessionPanel, {
        active,
        room,
        bot,
        cast,
        settings: phone,
      }),
    )
  }
  const quick = render('quick')
  assert.match(quick, /현재 장면/)
  assert.match(quick, /방 설정/)
  assert.match(quick, /영수증/)
  assert.match(quick, /이 방만/)
  assert.match(quick, /모든 방 공통/)
  assert.match(quick, /방 상세 설정/)
  assert.doesNotMatch(quick, /test-mask|API 키|type="password"/)
  assert.match(render('scene'), /저장된 기억/)
  assert.match(render('receipts'), /불러오는 중/)
  const output = render('output')
  assert.match(output, /aria-label="입력 한도"[^>]*max="8192"[^>]*value="4096"/)
  assert.match(output, /<strong>전체 설정<\/strong>/)
  assert.doesNotMatch(output, /test-mask|API 키|type="password"/)
  const cast = render('cast')
  assert.match(cast, /aria-label="나래"/)
  assert.match(cast, /작품에서 편집/)
  const persona = render('persona')
  assert.match(persona, /aria-label="페르소나 이름"/)
  assert.match(persona, /type="file"/)
  assert.match(persona, /이미지 삭제/)
  assert.match(persona, /보관함을 여는 중/)
  const notes = render('notes')
  assert.match(notes, /노트 추가하기/)
  assert.match(notes, /보관함을 여는 중/)
  const memory = render('memory')
  assert.match(memory, /기억 관리/)
  assert.match(memory, /인물 관계도/)
  assert.match(memory, /aria-label="기억 작성·요약 프롬프트"/)
  const general = render('general')
  assert.match(general, /aria-label="채팅방 이름"/)
  for (const format of ['PDF', 'EPUB', 'JSON', 'TXT']) assert.ok(general.includes('>' + format + '</button>'))
})
