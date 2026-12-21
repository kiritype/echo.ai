import assert from 'node:assert/strict'
import test from 'node:test'
import { renderNames } from '../shared/chat/names.ts'
import { displayBlocks } from '../shared/chat/replyMarkdown.ts'
import { seeds } from '../server/storage/seeds.ts'
import { renderOpening } from '../src/shared/renderOpening.ts'
import { buildContext } from '../server/memory/memory.ts'
import { contextChunks } from '../server/memory/chunks.ts'
import { tokens } from '../server/chat/transcript.ts'
import { Store } from '../server/storage/store.ts'
import { recordingContext } from '../server/chat/context.ts'
import { sceneStatus } from '../shared/chat/sceneStatus.ts'
import { widgetInputs } from '../shared/widgets/widgetParser.ts'

const names = { userName: '하늘', title: '별빛 도서관', self: '해인' }

test('names are literal, case insensitive, scoped and never recursively expanded', () => {
  const text = '{{USER}} {{cHar}} {{Self}} {{length}} {{unknown}}'
  assert.equal(renderNames(text, { ...names, length: 400 }), '하늘 별빛 도서관 해인 400 {{unknown}}')
  assert.equal(renderNames(text, { self: '해인' }), '{{USER}} {{cHar}} 해인 {{length}} {{unknown}}')
  const data = { title: '$& {{user}}', userName: '$1 {{char}}' }
  assert.equal(renderNames('{{char}} · {{user}}', data), '$& {{user}} · $1 {{char}}')
})

test('prose around code, links, widgets and original image instructions expands independently', () => {
  for (const literal of [
    '`{{user}}` · `` a ` {{char}} ``',
    '```jsx\r\n<Status text="{{char}}" />\r\n{{USER}}\r\n```',
    '~~~\n{{user}}\n~~~~',
    '    {{user}}',
    '<pre><code>{{char}}</code></pre> · <kbd>{{user}}</kbd>',
    '<!--\n{{user}}\n-->',
    '<Status\n  label="{{user}}"\n  data={{"info":"{{char}}"}}\n/>',
    'https://example.invalid/{{user}}/{{char}}.jpg?key={{self}}',
    '//example.invalid/{{user}} · /images/{{char}} · /uploads/{{self}}',
    '![{{char}}](asset:{{user}}) · {{img::{{char}}_{{self}}}}',
    '[그림](/relative/{{user}}.png)',
    '[사진]: /relative/{{char}}',
  ]) {
    assert.equal(
      renderNames('{{char}}\n' + literal + '\n{{user}}', names),
      '별빛 도서관\n' + literal + '\n하늘',
    )
  }
  const html = '<span title="{{user}}">{{user}}</span>'
  assert.equal(renderNames(html, names), '<span title="{{user}}">하늘</span>')
})

test('message names cannot turn into HTML, Markdown images or widget calls', () => {
  const userName = '<Status /> **가** ![x](https://example.invalid/x) & "나"'
  const work = { title: '<img src=x>', components: [{ name: 'Status' }] }
  const hrefs: string[] = []
  const source = '{{user}} · {{char}} · `{{user}}`\n\n<Status label="{{char}}" />'
  const parts = displayBlocks(source, work, userName, (href) => {
    hrefs.push(href)
    return href
  })
  assert.deepEqual(hrefs, [])
  assert.equal(parts.length, 2)
  assert.match(parts[0].html!, /&#60;Status \/&#62; \*\*가\*\*/)
  assert.match(parts[0].html!, /&#60;img src=x&#62; · <code>{{user}}<\/code>/)
  assert.doesNotMatch(parts[0].html!, /<img|<strong>|<Status/)
  assert.equal(parts[1].jsx, '<Status label="{{char}}" />')
})

test('the display parser respects the same literal boundaries as the sent text', () => {
  const work = { title: names.title, components: [] }
  for (const literal of [
    '안녕\n    {{user}}',
    '안녕\n\n    {{user}}',
    '```html\n<div>{{user}}</div>\n```',
    '<code>\n{{user}}\n</code>',
    '~~~~\n~~~\n{{user}}\n~~~~',
    '`a`` {{user}} ``a`',
  ]) {
    const input = literal + '\n\n{{user}}'
    assert.equal(renderNames(input, names), literal + '\n\n하늘')
    const html = displayBlocks(input, work, names.userName)
      .map((block) => block.html)
      .join('')
    assert.equal(html.match(/{{user}}/g)?.length, 1)
    assert.equal(html.match(/하늘/g)?.length, 1)
  }
})

test('literal names in a saved greeting survive changes and branches without leaking into preferences', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = {
    ...seeds[1],
    greeting: '{{USER}}\n\n**설명**\n\n{{char}}\n\n<Status label="{{user}}" />',
    title: '{{user}} · {{img::그림}}',
    components: [{ id: 'w', name: 'Status', code: 'function Status(){return null}', description: '' }],
  }
  store.saveBot(bot)
  const userName = '<Status />'
  store.saveSettings({ ...store.settings, userName })
  const opened = store.start(bot)
  const expected = userName + '\n\n**설명**\n\n' + bot.title + '\n\n<Status label="{{user}}" />'
  assert.equal(opened.messages[0].content, expected)
  assert.ok(opened.openingNames)
  const settings = store.roomSettings(opened.id)
  assert.ok(!('openingNames' in settings.prefs))
  store.savePrefs(settings, '다른 방 제목', { ...settings.prefs, userName: '다른 이름' })
  const room = store.room(opened.id)
  const branch = store.create(bot, room, room.count)
  assert.equal(store.create(bot, room, 0).openingNames, undefined)
  const updated = { ...bot, title: '다른 작품명' }
  for (const saved of [room, branch]) {
    assert.equal(saved.messages[0].content, expected)
    assert.ok(!('openingNames' in saved.prefs))
    const preview = store.library(true).rooms.find((r) => r.id === saved.id)!
    assert.equal(preview.last, userName + ' 설명 ' + bot.title)
    const blocks = displayBlocks(
      expected,
      updated,
      saved.prefs.userName,
      undefined,
      undefined,
      saved.openingNames,
    )
    assert.deepEqual(
      blocks.filter((b) => b.jsx).map((b) => b.jsx),
      ['<Status label="{{user}}" />'],
    )
    assert.match(blocks[0].html!, /&#60;Status \/&#62;/)
    assert.match(blocks[0].html!, /<strong>설명<\/strong>/)
    assert.match(blocks[0].html!, /{{user}} · {{img::그림}}/)
    assert.doesNotMatch(blocks[0].html!, /<img|다른 이름/)
    const model = buildContext(
      updated,
      saved.memory,
      [...saved.messages, { role: 'user', content: '다음' }],
      {
        ...saved.prefs,
        openingNames: saved.openingNames,
        contextSize: 4096,
      },
    )
    assert.ok(model.system.includes('[첫 대사] ' + JSON.stringify(expected)))
    const recording = recordingContext(updated, saved, store.settings)
    assert.equal(
      JSON.parse(recording.messages[0].content).turns[0].content,
      expected.split('\n\n<Status label')[0],
    )
  }
  store.replaceAfter(branch.id, 0, [{ role: 'assistant', content: '직접 수정한 {{user}}' }])
  assert.equal(store.room(branch.id).openingNames, undefined)
  assert.deepEqual(store.room(opened.id).openingNames, opened.openingNames)
})

test('opening preview uses the selected persona and work title, independent of cast activation and order', () => {
  for (const characters of [
    seeds[0].characters,
    seeds[0].characters.toReversed(),
    seeds[0].characters.map((actor) => ({ ...actor, enabled: false })),
    [],
  ]) {
    const work = { ...seeds[0], title: names.title, characters }
    assert.equal(renderOpening(work, names.userName, '{{user}} · {{CHAR}}'), '하늘 · 별빛 도서관')
  }
})

test('a name resembling JSX cannot create or replace a scene on a paged transcript', (t) => {
  const store = new Store(':memory:')
  t.after(() => store.db.close())
  const bot = {
    ...seeds[1],
    greeting: '{{user}}',
    components: [{ id: 'w', name: 'Status', code: 'function Status(){return null}', description: '' }],
  }
  store.saveBot(bot)
  store.saveSettings({ ...store.settings, userName: '<Status location="거짓 장소" />' })
  for (const real of [false, true]) {
    const greeting = (real ? '<Status location="정원" />\n\n' : '') + bot.greeting
    const room = store.start({ ...bot, greeting })
    const status = sceneStatus(room.messages, bot.components, 'Status', widgetInputs, room.openingNames)
    assert.equal(status?.place, real ? '정원' : undefined)
    const turns = Array.from({ length: 21 }, () => [
      { role: 'user' as const, content: '질문' },
      { role: 'assistant' as const, content: '답변' },
    ]).flat()
    store.replaceAfter(room.id, 1, turns)
    assert.equal(store.recentRoom(room.id).previousScene?.index, real ? 0 : undefined)
  }
})

test('pinned turns keep original text and cost both inside and outside the recent window', () => {
  const original = [
    { role: 'user', content: '{{user}}' },
    { role: 'assistant', content: '{{char}}' },
    { role: 'user', content: '다음 {{user}}' },
    { role: 'assistant', content: '이어서 {{char}}' },
    { role: 'user', content: '지금 {{user}}' },
  ] as const
  for (const historyTurns of [1, 2]) {
    const context = buildContext(
      { ...seeds[0], title: names.title },
      { summary: '', facts: [], relations: [] },
      [...original],
      {
        userName: names.userName,
        persona: '',
        contextSize: 4096,
        historyTurns,
        selection: new Map([[1, 'pin']]),
      },
    )
    assert.deepEqual(
      context.messages.map((m) => m.content),
      ['{{user}}', '{{char}}', '다음 하늘', '이어서 별빛 도서관', '지금 하늘'],
    )
    assert.equal(
      context.recallReport.selected?.[0].originalTokens,
      tokens('{{user}}') + tokens('{{char}}') + 12,
    )
    assert.equal(context.inputParts.input, tokens('지금 하늘'))
    assert.equal(original[4].content, '지금 {{user}}')
  }
})

test('retrieved summaries, keywords and facts resolve on a copy', () => {
  const chunk = {
    turn: 1,
    source: 'model' as const,
    summary: '{{char}} 방문',
    characters: [],
    keywords: ['{{user}}'],
    factIds: ['a'],
    relations: [],
  }
  const facts = [{ id: 'a', content: '{{user}}의 책', keywords: [], pinned: true }]
  const [resolved] = contextChunks(
    [chunk],
    { summary: '', facts, relations: [] },
    1,
    new Map(),
    false,
    (text) => renderNames(text, names),
  )
  assert.equal(resolved.summary, '별빛 도서관 방문')
  assert.deepEqual(resolved.keywords, ['하늘'])
  assert.deepEqual(resolved.facts, ['하늘의 책'])
  assert.equal(chunk.summary, '{{char}} 방문')
  assert.equal(facts[0].content, '{{user}}의 책')
})
