import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'

test('chat language changes translate controls and keep drafts, messages, memory and relationships intact', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  store.saveBot(seeds[0])
  const room = store.start(seeds[0])
  const bot = { ...seeds[0], title: 'Story', characters: [] }
  const raw = '사용자 원문 {0} · 테스트'
  room.title = 'Chat'
  room.prefs.userName = 'Sam'
  room.messages = [
    { role: 'user', content: raw },
    { role: 'assistant', content: 'OK' },
  ]
  room.count = 2
  room.messageIds = ['u1', 'a1']
  const fact = { id: 'f', content: raw, pinned: false, keywords: [], validFrom: 1 }
  room.memory = {
    summary: raw,
    facts: [fact],
    relations: [{ id: 'r', from: 'Sam', to: 'Alice', label: 'Friend', detail: raw }],
  }
  const connection = {
    id: 'active',
    name: 'Test',
    provider: 'openai',
    apiKey: 'mask',
    baseUrl: 'https://example.invalid',
  }
  const route = { ...connection, connectionId: connection.id, model: 'sample' }
  const settings = { ...store.settings, chat: route, memory: route, connections: [connection] }
  const person = { name: 'Alice', subject: 'npc:alice', kind: 'npc', active: true }
  const progress = { activeJob: { kind: 'send', stage: 'memory', memoryModel: 'sample' }, result: {} }
  const snapshot = structuredClone({ room, bot, settings })
  const files = [
    'ChatHeader',
    'Composer',
    'ChatStatus',
    'messages/MessageList',
    'messages/TurnMenu',
    'messages/TurnSearch',
    'messages/RetryPanel',
    'messages/PersonProfile',
    'messages/PersonRelations',
    'memory/MemoryPanel',
    'memory/MemoryFacts',
    'memory/MemoryHistory',
    'export/SessionExport',
  ]
  const components = Object.assign(
    {},
    ...(await Promise.all(files.map((file) => vite.ssrLoadModule('/src/chat/' + file + '.tsx')))),
  )

  for (const [language, turn, memo, add] of [
    ['ko', '1턴', '공통 메모', '관계 추가'],
    ['en', 'Turn 1', 'Shared memo', 'Add relationship'],
    ['ja', '1ターン', '共通メモ', '関係を追加'],
    ['ko', '1턴', '공통 메모', '관계 추가'],
  ]) {
    setPreference(language)
    function render(name: string, props: object, containsRaw = false) {
      const html = renderToStaticMarkup(createElement(components[name], { room, bot, settings, ...props }))
      if (containsRaw) assert.ok(html.includes(raw), name + ' lost the original text')
      // Check accessible names and hints as well as visible labels. Synthetic data is
      // entirely ASCII apart from the user text, which itself contains a placeholder.
      const ui = html.replaceAll(raw, '')
      if (language === 'ko') assert.match(ui, /[가-힣]/, name)
      else assert.doesNotMatch(ui, /[가-힣]/, name + ' · ' + language)
      assert.doesNotMatch(ui, /\{\d+\}/, name)
      return html
    }
    const header = render(
      'ChatHeader',
      { title: raw, turns: 1, drawer: {}, cast: { onCount: 1, total: 2 } },
      true,
    )
    assert.ok(header.includes(turn))
    render('Composer', { remote: true, draft: { input: raw, popup: 'plus' }, drawer: {}, progress }, true)
    render('ChatStatus', { progress })
    render('MessageList', {
      progress: { rendered: room.messages },
      actions: {},
      highlight: {},
      retryInput: {},
      onceIds: [],
    })
    render('TurnMenu', { anchor: { index: 1 }, onceIds: [] })
    assert.ok(render('TurnSearch', {}, true).includes('aria-label="' + turn + '"'))
    const index = components.indexTurns(room.messages)
    assert.equal(components.searchTurns(index, {}, room.messageIds, [], turn, 'all').results[0]?.id, 'a1')
    render('RetryPanel', { guidance: raw }, true)
    render('PersonProfile', { person, promote: async () => {}, onDirty: () => {} })
    const guest = { id: 'guest', name: 'Lily', description: '', avatar: '', firstSeenTurn: 1 }
    const profile = (local: boolean, change: object = {}) => {
      const cast = [{ ...guest, ...change }]
      return render('PersonProfile', {
        person: { name: guest.name, kind: 'cast', subject: 'cast:' + guest.id, active: true },
        bot: { ...bot, characters: cast },
        room: { ...room, prefs: { ...room.prefs, guestCharacters: local ? cast : [] } },
        editGuest: () => {},
        removeGuest: () => {},
      })
    }
    const remove = /class="actor-remove"/
    assert.match(profile(true), remove)
    // A manual profile edit or participation change clears the automatic marker.
    assert.match(profile(true, { firstSeenTurn: undefined }), remove)
    assert.doesNotMatch(profile(true, { actorSource: { id: 'vault', version: 1 } }), remove)
    assert.doesNotMatch(profile(false), remove)
    render('PersonRelationList', { person, people: [person], events: [] }, true)
    const memory = render('MemoryPanel', { generating: true }, true)
    assert.ok(memory.includes(memo))
    assert.doesNotMatch(memory, /<textarea[^>]*disabled/)
    assert.ok(render('MemoryPanel', { generating: true, relationsOnly: true }).includes(add))
    render('MemoryFacts', { facts: [fact], turn: 1 }, true)
    render(
      'MemoryVersions',
      {
        history: [
          {
            id: 'old',
            value: { memory: room.memory, processed: 2 },
            note: '모델 요약 · 메시지 2개까지',
            date: 1000,
          },
        ],
        characters: [],
        userName: 'Sam',
      },
      true,
    )
    render('SessionExport', { initial: 'pdf' })
    assert.deepEqual({ room, bot, settings }, snapshot)
  }
})
