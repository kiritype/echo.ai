import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { buildContext } from '../server/memory/memory.ts'
import { extractionPrompt } from '../server/memory/extraction.ts'
import { botSchema, prefsSchema } from '../server/storage/schema.ts'
import { Store } from '../server/storage/store.ts'
import { guestChangeSchema, readActors, saveActors, withGuests } from '../server/works/actors.ts'
import { insertActor } from '../shared/characters/actors.ts'
import { combinedBot } from '../shared/characters/cast.ts'
import { richBlocks } from '../shared/chat/replyMarkdown.ts'
import { isSpeakerFormat, speakerDisplay } from '../shared/chat/speakers.ts'
import { activationKeywords, type Bot, type Character, type Turn } from '../shared/types.ts'
import { exportCharacters, parseCharacters } from '../src/editor/characters/characterFiles.ts'
import { prepareDraft, validateDraft } from '../src/editor/editorDraft.ts'
import { changes } from '../src/editor/editorState.ts'
import { newCard } from '../src/vault/characters/actorDraft.ts'

const character: Character = {
  id: 'queen',
  name: '엘리자베스',
  avatar: '/art/queen.webp',
  description: '여왕',
  speakerAliases: ['엘리', 'Elizabeth', 'エリー'],
  always: false,
  keywords: ['왕관'],
}
const bot: Bot = {
  id: randomUUID(),
  title: '첫눈',
  description: '',
  greeting: '첫 장면',
  cover: '/art/cover.webp',
  prompt: '눈이 내린다.',
  characters: [character],
  tags: [],
  images: [],
  components: [],
  lore: [],
  speakerFormat: '**NPC |**',
}
const mark = (text: string, format = bot.speakerFormat) =>
  richBlocks(text, [{ name: 'Status' }], undefined, format)
const names = (text: string, format?: string) => mark(text, format).flatMap((part) => part.speaker ?? [])

test('ordinary paragraphs split only at a completed speaker marker followed by speech on that line', () => {
  const parts = mark(
    '첫눈이 왔다.\n**엘리 |** “어서 *와*.”\n**Elizabeth |** Hi!\n**エリー |** どうぞ。\n창문이 열렸다.',
  )
  assert.deepEqual(
    parts.map((p) => p.speaker),
    [undefined, '엘리', 'Elizabeth', 'エリー', undefined],
  )
  assert.match(parts[1].html!, /“어서 <em>와<\/em>.”/)
  assert.match(parts[4].html!, /창문이 열렸다/)
  const line = '<<Luna>> 안녕하세요'
  for (let size = 0; size <= line.length; size++) {
    const found = names(line.slice(0, size), '<<NPC>>')
    assert.deepEqual(found, size <= line.indexOf('안') ? [] : ['Luna'])
  }
  assert.match(mark(line, '')[0].html!, /&lt;&lt;Luna&gt;&gt; 안녕하세요/)
  assert.deepEqual(names('【エリー】こんにちは', '【NPC】'), ['エリー'])
  assert.deepEqual(names('**엘리** | hi', '**NPC** |'), ['엘리'])
  assert.deepEqual(names('A.+ [리사] "Hello"', 'A.+ [NPC]'), ['리사'])
  assert.deepEqual(names('A123 [리사] "Hello"', 'A.+ [NPC]'), [])
  for (const f of ['이름', 'NPC', 'NPC NPC:', '[NPC]\n', 'x'.repeat(61) + 'NPC:']) {
    assert.equal(isSpeakerFormat(f), false)
    assert.equal(botSchema.safeParse({ ...bot, speakerFormat: f }).success, false)
  }
})

test('plain emphasis, incomplete lines, embedded markup and non-paragraph blocks stay outside bubbles', () => {
  const dialogue = '**엘리 |** 안녕'
  for (const text of [
    '**엘리 |**\n다음 문장',
    '**일반 강조** 다음 문장',
    '다음 ' + dialogue,
    '**아침** ' + dialogue,
    '> ' + dialogue,
    '- ' + dialogue,
    '~~~md\n' + dialogue + '\n~~~',
    '~~~html\n<p>' + dialogue + '</p>\n~~~',
    '<div>\n' + dialogue + '\n</div>',
    '설명 <span>\n' + dialogue + '\n</span>',
    dialogue + ' ![](https://images.invalid/1.webp)',
    dialogue + ' <Status />',
    '제목 | 표\n---|---\n**엘리 \\|** 안녕 | 내용',
    '    ' + dialogue,
  ])
    assert.deepEqual(names(text), [], text)
  assert.deepEqual(names('설명 <span>\n' + dialogue + '\n</span>\n' + dialogue), ['엘리'])
})

test('speech and JSX share a single ordered Markdown parse with the saved and draft image relay', () => {
  const first = 'https://images.invalid/first.webp'
  const last = 'https://images.invalid/last.webp'
  const text = [
    '![](' + first + ')',
    '**엘리 |** 안녕.',
    '<Status data="ok" />',
    '**엘리 |** ![](' + last + ')',
    '**엘리 |** 다음에 봐.',
  ].join('\n')
  for (const format of [undefined, '**NPC |**', 'NPC:', '<<NPC>>']) {
    const images: string[] = []
    const parts = richBlocks(text, [{ name: 'Status' }], (url) => 'asset:' + images.push(url), format)
    assert.deepEqual(images, [first, last])
    assert.deepEqual(
      parts.flatMap((part) => part.jsx ?? []),
      ['<Status data="ok" />'],
    )
    if (format === '**NPC |**') {
      assert.deepEqual(
        parts.map((part) => part.speaker),
        [undefined, '엘리', undefined, undefined, '엘리'],
      )
    }
  }
})

test('work and room aliases select only one active person without changing the displayed spelling', () => {
  const guest = {
    ...character,
    id: 'guest',
    name: '친구',
    speakerAliases: ['엘리', '친구님'],
    avatar: '/art/g.webp',
  }
  const merged = combinedBot(bot, { guestCharacters: [guest] })
  const prefs = { userName: '에밀리' }
  const display = speakerDisplay(merged, prefs)!
  assert.equal(display.format, bot.speakerFormat)
  assert.equal(display.portrait('엘리자베스'), character.avatar)
  assert.equal(display.portrait('Ｅｌｉｚａｂｅｔｈ'), character.avatar)
  assert.equal(display.portrait('エリー'), character.avatar)
  assert.equal(display.portrait('친구님'), guest.avatar)
  for (const label of ['엘리', '미등록', '왕관']) assert.equal(display.portrait(label), '')
  const off = speakerDisplay(merged, { ...prefs, disabledCharacterIds: ['guest'] })!
  assert.equal(off.portrait('친구님'), '')
  assert.equal(off.portrait('엘리'), '')
  assert.equal(speakerDisplay(bot, { userName: '엘리' })!.portrait('엘리'), '')
  assert.equal(speakerDisplay(bot, { ...prefs, speakerFormat: '<<NPC>>' })!.format, '<<NPC>>')
  assert.equal(speakerDisplay(bot, { ...prefs, speakerFormat: '' }), undefined)
  assert.equal(speakerDisplay({ ...bot, speakerFormat: undefined }, prefs), undefined)
  for (const other of [
    { ...guest, name: '엘리자베스' },
    { ...guest, name: '엘리자베스', enabled: false },
  ]) {
    const duplicate = speakerDisplay({ ...bot, characters: [character, other] }, prefs)
    assert.equal(duplicate!.portrait('엘리자베스'), '')
  }
})

test('aliases survive editing, character JSON, storage, vault copies and room guests', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const original = { ...bot, speakerFormat: undefined }
  assert.deepEqual(changes(bot, original), ['기본 정보'])
  const draft = { ...bot, characters: [{ ...character, speakerAliases: [' 엘리 ', '', '엘리', 'エリー'] }] }
  assert.equal(validateDraft(draft, []), undefined)
  const saved = botSchema.parse(prepareDraft(original, draft))
  assert.deepEqual(saved.characters[0].speakerAliases, ['엘리', 'エリー'])
  const json = exportCharacters(saved.characters)
  assert.deepEqual(parseCharacters(json, [])[0].speakerAliases, ['엘리', 'エリー'])
  assert.equal(parseCharacters('[{"name":"과거","description":""}]', [])[0].speakerAliases, undefined)
  for (const bad of [true, [3], ['x'.repeat(101)], ['\r줄\n바꿈']]) {
    assert.throws(() => parseCharacters(JSON.stringify([{ ...character, speakerAliases: bad }]), []), /별칭/)
  }
  store.saveBot(saved)
  assert.equal(store.bot(saved.id).speakerFormat, bot.speakerFormat)
  assert.deepEqual(store.bot(saved.id).characters[0].speakerAliases, ['엘리', 'エリー'])
  const room = store.start(saved)
  const card = { ...newCard(null), name: '조연', speakerAliases: ['손님'], avatar: '/art/visitor.webp' }
  saveActors(store.db, { ...readActors(store.db), items: [card] })
  const [copy] = readActors(store.db).items
  const cast = insertActor(saved, copy, { name: card.name, role: '', group: '', expressionMode: 'auto' })
  const change = guestChangeSchema.parse({
    baseUpdated: room.updated,
    guestCharacters: cast.characters.slice(1),
    guestImages: [],
  })
  const prefs = withGuests(saved, prefsSchema.parse({ ...room.prefs, speakerFormat: '' }), change)
  store.savePrefs(room, room.title, prefs)
  const reopened = store.room(room.id)
  assert.equal(reopened.prefs.speakerFormat, '')
  assert.deepEqual(reopened.prefs.guestCharacters![0].speakerAliases, ['손님'])
  assert.equal(prefsSchema.safeParse({ ...room.prefs, speakerFormat: 'NPC' }).success, false)
})

test('speech settings and aliases never participate in character activation, memory or chat prompts', () => {
  const plain = {
    ...bot,
    speakerFormat: undefined,
    characters: [{ ...character, speakerAliases: undefined }],
  }
  const memory = { summary: '', facts: [], relations: [] }
  const options = { userName: '나', persona: '', contextSize: 8000, historyTurns: 6 }
  const turns: Turn[] = [
    { role: 'user', content: '엘리' },
    { role: 'assistant', content: '**엘리 |** 반가워요.\n**엘리 |** 또 왔군요.' },
    { role: 'user', content: '이어서' },
  ]
  assert.deepEqual(activationKeywords(character), ['엘리자베스', '왕관'])
  const context = buildContext(bot, memory, turns, options)
  assert.deepEqual(context.activatedCharacters, [])
  assert.deepEqual(context, buildContext(plain, memory, turns, options))
  const extraction = (work: Bot) =>
    extractionPrompt(work, memory, turns, '나', undefined, {
      summaryLength: 300,
      summaryGuide: '',
      distinguishNamesakes: false,
    })
  assert.deepEqual(extraction(bot), extraction(plain))
})

test('a single work heading per answer and the current room persona survive drafting, retry and editing', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { MessageList, DraftAnswer } = await vite.ssrLoadModule('/src/chat/messages/MessageList.tsx')
  const { MessageEditor } = await vite.ssrLoadModule('/src/chat/messages/MessageEditor.tsx')
  const answer = '**엘리 |** 안녕!\n**별명 |** 잘 가.'
  const messages = [
    { role: 'assistant', content: bot.greeting },
    { role: 'user', content: answer },
    { role: 'assistant', content: answer },
  ]
  const render = (userName: string, edit = false) =>
    renderToStaticMarkup(
      createElement(MessageList, {
        bot,
        room: { prefs: { userName, avatar: '/art/' + userName + '.webp' }, messages },
        progress: { rendered: messages },
        actions: edit ? { editing: { pos: 2, content: answer } } : {},
        highlight: {},
        retryInput: {},
        onceIds: [],
      }),
    )
  for (const user of ['first', 'second']) {
    const html = render(user)
    assert.equal(html.match(/class="speaker-label work"/g)?.length, 2)
    assert.equal(html.match(/class="speaker-label me"/g)?.length, 1)
    assert.equal(html.match(/class="speaker-bubble"/g)?.length, 2)
    assert.equal(html.match(/<article/g)?.length, 3)
    assert.equal(html.match(/src="\/art\/queen.webp"/g)?.length, 1)
    assert.ok(html.includes('src="/art/' + user + '.webp"'))
    assert.ok(html.includes('>엘리<') && html.includes('>별명<') && !html.includes('엘리자베스'))
  }
  const editing = render('first', true)
  assert.equal(editing.match(/class="speaker-label work"/g)?.length, 2)
  const editor = renderToStaticMarkup(
    createElement(MessageEditor, {
      edit: { pos: 2, content: messages[2].content, offset: 0 },
    }),
  )
  assert.match(editor, /<textarea[^>]*>\*\*엘리 \|\*\* 안녕!/)
  assert.doesNotMatch(editor, /speaker-bubble/)
  for (const retry of [true, false]) {
    const draft = renderToStaticMarkup(
      createElement(DraftAnswer, {
        bot,
        prefs: { userName: '나' },
        progress: { draft: { retry, content: answer } },
      }),
    )
    assert.equal(draft.match(/class="speaker-label work"/g)?.length, 1)
    assert.equal(draft.match(/class="speaker-bubble"/g)?.length, 2)
  }
})
