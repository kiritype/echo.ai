import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import type { SessionTab } from '../src/chat/session/SessionPanel.tsx'
import { defaultRoomModels } from '../shared/models/roomModels.ts'
import { verifiedFlex } from './flexFixture.ts'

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
  const { MemoryPanel } = await vite.ssrLoadModule('/src/chat/memory/MemoryPanel.tsx')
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
    provider: 'openai' as const,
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
  room.prefs.models = defaultRoomModels(phone)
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
  assert.match(header, /title="인물 관리"/)
  assert.doesNotMatch(header, /appearance-shortcut/)
  assert.match(header, /두 번째 세션<\/button><button[^>]*aria-label="세션 이름 변경"/)
  assert.doesNotMatch(header, /작품 편집|aria-label="세션 이름 변경"[^>]*disabled/)
  assert.match(renderHeader(true), /aria-label="세션 이름 변경"[^>]*disabled/)
  const renderName = (locked: boolean) =>
    renderToStaticMarkup(
      createElement(RoomNameEditor, {
        room: { ...room, title: '두 번째 세션' },
        locked,
      }),
    )
  const name = renderName(false)
  assert.match(name, /<input[^>]*aria-label="세션 이름"[^>]*maxLength="100"[^>]*value="두 번째 세션"/i)
  assert.match(name, />저장<\/button>.*>취소<\/button>/)
  assert.match(renderName(true), /disabled[^>]*>저장<\/button>/)
  assert.match(header, /popovertarget="echo-navigation"/i)
  assert.match(header, /title="이 방의 설정 열기"/)
  const renderMenu = (settings: typeof phone) =>
    renderToStaticMarkup(
      createElement(Composer, {
        room: { ...room, prefs: { ...room.prefs, models: defaultRoomModels(settings) } },
        remote: true,
        settings,
        draft: { input: '', popup: 'plus' },
        drawer: {},
        progress: {},
      }),
    )
  const menu = renderMenu(phone)
  assert.match(menu, /채팅방 설정/)
  assert.match(menu, /인물 관리/)
  assert.match(menu, /기억 관리/)
  assert.match(menu, /관계도/)
  assert.match(menu, /작품 편집/)
  assert.match(menu, /대화 내보내기/)
  assert.match(menu, /대화 모델 빠른 전환/)
  assert.doesNotMatch(menu, /이 방의 처리 등급/)
  const baseUrl = 'https://api.openai.com/v1'
  const verified = {
    ...phone,
    ...verifiedFlex({ provider: 'openai', model: route.model }),
    connections: [{ ...connection, baseUrl }],
    chat: { ...phone.chat, baseUrl },
    memory: { ...phone.memory, baseUrl },
  }
  assert.doesNotMatch(renderMenu({ ...verified, labs: { flex: false } }), /이 방의 처리 등급/)
  assert.match(renderMenu(verified), /이 방의 처리 등급/)
  assert.match(menu, /현재 장면/)
  assert.doesNotMatch(menu, /data-target="searchChat"/)
  assert.match(menu, /대화 모델 빠른 전환 · 이 방 · sample/)
  assert.doesNotMatch(menu, /모든 방/)
  assert.match(menu, /저장된 연결/)
  assert.doesNotMatch(menu, /test-mask|API 키|type="password"/)
  for (const remote of [true, false]) {
    for (const phase of ['sending', 'answer', 'retry', 'memory', 'ready']) {
      const generating = phase !== 'ready'
      const active = phase === 'answer' || phase === 'retry' || phase === 'memory'
      const composer = renderToStaticMarkup(
        createElement(Composer, {
          room,
          remote,
          settings: phone,
          draft: { input: '메시지', popup: 'plus' },
          drawer: {},
          busy: generating,
          toolsLocked: false,
          progress: {
            generating,
            sending: phase === 'sending',
            activeJob: active
              ? {
                  kind: phase === 'retry' ? 'retry' : 'send',
                  stage: phase === 'memory' ? 'memory' : 'answer',
                }
              : undefined,
          },
        }),
      )
      assert.doesNotMatch(composer, /<textarea[^>]*disabled/)
      assert.match(composer, /<textarea[^>]*>메시지<\/textarea>/)
      assert.equal(composer.includes('title="생성 중지"'), active)
      assert.equal(/<button[^>]*class="send"[^>]*disabled/.test(composer), phase === 'sending')
      for (const label of ['인물 관리', '기억 관리', '관계도']) {
        const button = composer.match(/<button\b[^>]*>.*?<\/button>/gs)?.find((s) => s.includes(label))
        assert.ok(button)
        assert.doesNotMatch(button, /disabled/)
      }
    }
  }
  function render(active: SessionTab, generating = false) {
    const cast = createElement(RoomCast, {
      characters: [{ id: 'guest', name: '나래' }],
      edit: () => {},
    })
    return renderToStaticMarkup(
      createElement(SessionPanel, {
        active,
        generating,
        room,
        bot,
        cast,
        settings: phone,
      }),
    )
  }
  const reading = render('reading')
  assert.match(reading, /현재 장면/)
  assert.match(reading, /방 설정/)
  assert.match(reading, /영수증/)
  assert.match(reading, /aria-label="글자 크기 늘리기"/)
  assert.match(reading, /aria-label="속마음 색상"/)
  assert.doesNotMatch(reading, /방 상세 설정|test-mask|API 키|type="password"/)
  const nav = (html: string) =>
    [...(html.match(/<nav[^>]+>.*?<\/nav>/s)?.[0] ?? '').matchAll(/<button[^>]+aria-label="([^"]+)"/g)].map(
      (m) => m[1],
    )
  const quick = render('quick')
  assert.deepEqual(nav(quick), [
    '모델 설정',
    '읽기·표시',
    '입출력',
    '인물 관리',
    '페르소나',
    '기억·관계',
    '노트',
    '방 관리',
  ])
  assert.ok(quick.indexOf('class="sp-tools"') < quick.indexOf('class="sp-body'))
  assert.deepEqual(nav(render('scene')), [])
  assert.deepEqual(nav(render('receipts')), [])
  assert.match(quick, /입출력 세부 설정/)
  assert.match(quick, /기본값 비교/)
  assert.match(quick, /data-scope-jump="maxTokens"/)
  assert.doesNotMatch(quick, /test-mask|API 키|type="password"|sp-footer/)
  for (const tab of ['reading', 'output', 'memory', 'cast', 'persona', 'notes', 'general'] as const) {
    const panel = render(tab)
    assert.deepEqual(nav(panel), nav(quick))
    assert.equal(panel.match(/<nav.*?<\/nav>/s)?.[0].match(/aria-pressed="true"/g)?.length, 1)
  }
  assert.match(render('scene'), /기억 관리/)
  assert.match(render('receipts'), /불러오는 중/)
  const output = render('output')
  assert.match(output, /aria-label="입력 한도"[^>]*max="8192"[^>]*value="4096"/)
  assert.match(output, /<strong>전체 설정<\/strong>/)
  assert.match(output, /현재 기본값 복사/)
  assert.match(output, /기억 모델 생성 설정/)
  assert.doesNotMatch(output, /test-mask|API 키|type="password"/)
  const cast = render('cast')
  assert.match(cast, /aria-label="나래 인물 관리"/)
  assert.match(cast, /role="switch"[^>]+aria-label="나래 참여"/)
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
  assert.match(memory, /AI 등장인물 자동 등록.*?role="switch"[^>]*checked/s)
  assert.match(memory, /작품명을 관계 상대로 사용/)
  const running = {
    ...room,
    messages: [...room.messages, { role: 'user', content: '입력' }, { role: 'assistant', content: '답변' }],
  }
  for (const tab of ['persona', 'notes', 'memory'] as const) {
    const panel = render(tab, true)
    assert.match(panel, /저장한 변경은 다음 요청부터 적용/)
    assert.doesNotMatch(panel, /<fieldset[^>]*disabled/)
  }
  for (const relationsOnly of [false, true]) {
    const panel = renderToStaticMarkup(
      createElement(MemoryPanel, { room: running, bot, settings: phone, relationsOnly, generating: true }),
    )
    const buttons = panel.match(/<button\b[^>]*>.*?<\/button>/gs) ?? []
    const summary = buttons.find((s) => s.includes(relationsOnly ? '지금 갱신' : '지금 요약'))
    assert.ok(summary?.includes('disabled'))
    if (relationsOnly) {
      const add = buttons.find((s) => s.includes('관계 추가'))
      assert.ok(add && !add.includes('disabled'))
    } else {
      assert.match(panel, /공통 메모/)
      assert.doesNotMatch(panel, /<textarea[^>]*disabled/)
    }
  }
  assert.match(memory, /aria-label="기억 작성·요약 프롬프트"/)
  const general = render('general')
  assert.match(general, /aria-label="채팅방 이름"/)
  assert.doesNotMatch(general, /type="color"/)
  assert.match(general, /답변의 외부 이미지 표시/)
  for (const format of ['PDF', 'EPUB', 'JSON', 'TXT']) assert.ok(general.includes('>' + format + '</button>'))
  const { outputLimits } = await vite.ssrLoadModule('/src/chat/session/OutputSettings.tsx')
  const budget = (patch: object) => outputLimits(room, { ...room.prefs, ...patch }, phone)
  assert.equal(room.prefs.maxTokens, 8000)
  assert.equal(budget({}).roomOutputMax, 2048)
  assert.equal(budget({ fontSize: 19 }).invalidOutput, false)
  assert.equal(budget({ maxTokens: 2049 }).invalidOutput, true)
  assert.equal(budget({ inputLimit: { ...route, tokens: 5000 } }).invalidOutput, true)
  assert.equal(budget({ maxTokens: 2048 }).invalidOutput, false)
})

test('room settings keep the last section while a new work with no status widget opens quick edit first', async () => {
  const { initialTab } = await import('../src/chat/session/useSessionDrawer.ts')
  const plain = { ...seeds[0], components: [], stateWidget: undefined }
  const status = {
    ...plain,
    components: [{ id: 'state', name: 'Status', description: '', code: '' }],
  }
  assert.equal(initialTab(plain, null), 'quick')
  assert.equal(initialTab(status, null), 'scene')
  assert.equal(initialTab(plain, 'scene'), 'scene')
  assert.equal(initialTab(status, 'quick'), 'quick')
  assert.equal(initialTab(status, 'notes'), 'notes')
  assert.equal(initialTab(plain, 'toString'), 'quick')
})

test('room settings restore only an editor, valid scroll offset and expansion flags', async () => {
  const { readPanelPosition } = await import('../src/chat/session/panelPosition.ts')
  const saved = { tab: 'output', top: 186.5, expanded: [false, true] }
  const read = (patch: object) => readPanelPosition(JSON.stringify({ ...saved, ...patch }))
  assert.deepEqual(read({ title: 'ignore' }), saved)
  assert.equal(read({ tab: 'quick' })?.tab, 'quick')
  for (const tab of ['scene', 'receipts', 'searchChat', 'constructor', 3])
    assert.equal(read({ tab }), undefined)
  for (const top of [-1, null, '14', 1e9]) assert.equal(read({ top }), undefined)
  for (const expanded of [['private'], [1], {}, Array(51).fill(false)])
    assert.equal(read({ expanded }), undefined)
  for (const raw of [null, '', 'null', '<bad>']) assert.equal(readPanelPosition(raw), undefined)
})

test('text exports fetch full pages only if needed and reject stale or incomplete transcripts', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { transcriptText } = await vite.ssrLoadModule('/src/chat/session/GeneralSettings.tsx')
  const room = {
    id: 'test-room',
    title: '여행',
    updated: 1,
    prefs: { userName: '여행자' },
    count: 2,
    messages: [
      { role: 'user', content: '이전 메시지' },
      { role: 'assistant', content: '최근 메시지' },
    ],
  }
  const partial = {
    ...room,
    partial: true,
    messages: [{ role: 'user', content: '' }, room.messages[1]],
  }
  const { signal } = new AbortController()
  let snapshot = room
  const fetch = t.mock.method(globalThis, 'fetch', async (url: string) => {
    assert.equal(url, '/api/rooms/test-room')
    return Response.json(snapshot)
  })
  assert.match(await transcriptText(room, 'txt', signal), /이전 메시지/)
  assert.equal(fetch.mock.callCount(), 0)
  assert.deepEqual(JSON.parse(await transcriptText(partial, 'json', signal)).messages, room.messages)
  assert.match(await transcriptText(partial, 'txt', signal), /이전 메시지[\s\S]*최근 메시지/)
  assert.equal(fetch.mock.callCount(), 2)
  snapshot = { ...room, updated: 2 }
  await assert.rejects(transcriptText(partial, 'json', signal), /대화가 변경/)
  snapshot = { ...room, messages: room.messages.slice(1) }
  await assert.rejects(transcriptText(partial, 'txt', signal), /대화가 변경/)
})
