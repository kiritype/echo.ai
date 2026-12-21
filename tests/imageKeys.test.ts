import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { richBlocks } from '../shared/chat/replyMarkdown.ts'
import { imagePackUrl, isImageKey, isImagePackUrl, widgetPackKey } from '../shared/works/imageKeys.ts'
import { buildContext } from '../server/memory/memory.ts'
import { generate } from '../server/models/providers.ts'
import { botSchema } from '../server/storage/schema.ts'
import { prepareDraft } from '../src/editor/editorDraft.ts'
import type { Bot } from '../shared/types.ts'

const pack = randomUUID()

test('only two- or three-part local image labels turn into pack lookups outside code', () => {
  const html = (text: string) =>
    richBlocks(text, [], () => assert.fail())
      .map((p) => p.html)
      .join('')
  for (const key of ['A.default', 'B_2.C-1.sun', '가.나']) {
    const path = imagePackUrl(pack, key)!
    assert.ok(isImagePackUrl(path))
    assert.equal(widgetPackKey('<img="' + key + '">'), key)
    assert.equal(widgetPackKey('asset:' + key), key)
    assert.ok(
      html('그림 <img="' + key + '"> 끝').includes('src="asset:pack/' + encodeURIComponent(key) + '"'),
    )
  }
  for (const key of ['A', 'A..B', 'A.B.C.D', '../x.png', 'https://host/img.png', 'A.%2f', 'A.B?x']) {
    assert.ok(!isImageKey(key))
    assert.equal(imagePackUrl(pack, key), undefined)
    assert.doesNotMatch(html('<img="' + key + '">'), /asset:pack/)
  }
  for (const source of [
    '`<img="A.B">`',
    '~~~\n<img="A.B">\n~~~',
    '<code><img="A.B"></code>',
    '<img="A.B" onload="x">',
  ])
    assert.doesNotMatch(html(source), /asset:pack/)
  assert.equal(imagePackUrl(undefined, 'A.B'), undefined)
  assert.ok(!isImagePackUrl('/api/image-packs/' + pack + '/A.%2F'))
  assert.ok(!isImagePackUrl('/api/image-packs/' + pack + '/A.%'))
})

const table = [
  '문을 열 때만 대사 위에 한 줄로 출력한다.',
  'A · 낮 / B · 밤',
  '<img="A.default">',
  '장면이 이어지면 반복하지 않는다.',
].join('\n')
const bot: Bot = {
  id: randomUUID(),
  title: '복도',
  description: '',
  prompt: table,
  greeting: '',
  cover: '',
  tags: [],
  images: Array.from({ length: 20 }, (_, i) => ({
    id: randomUUID(),
    name: 'gallery_' + i,
    url: '/uploads/' + randomUUID() + '.webp',
  })),
  components: [],
  characters: [],
  lore: [],
}
const options = { userName: '방문객', persona: '', contextSize: 100000, platformPrompt: '' }
const memory = { summary: '', facts: [], relations: [] }
const messages = [{ role: 'user' as const, content: '첫 방을 연다.' }]

test('custom image rules survive editing and reach the serialized provider request exactly once', async (t) => {
  const draft = { ...bot, imagePack: pack, autoImageKeys: false }
  const saved = botSchema.parse(prepareDraft(draft, draft))
  assert.equal(saved.imagePack, pack)
  assert.equal(saved.autoImageKeys, false)
  assert.equal(saved.prompt, table)
  const input = buildContext(saved, memory, messages, options)
  let calls = 0
  t.mock.method(globalThis, 'fetch', async (_url: string, init: RequestInit) => {
    calls++
    const body = JSON.parse(String(init.body))
    const sent = body.messages.map((m: { content: string }) => m.content).join('\n')
    assert.equal(sent.split(table).length, 2)
    assert.doesNotMatch(sent, /공용 이미지|gallery_|이미지 묶음|내부 이미지는/)
    return Response.json({ choices: [{ message: { content: '확인' } }] })
  })
  await generate(
    {
      provider: 'openrouter',
      model: 'anthropic/claude-sonnet-4-5',
      connectionId: 'test',
      apiKey: 'test',
      temperature: 0.8,
      maxTokens: 3000,
      baseUrl: '',
    },
    input.system,
    input.messages,
    () => {},
  )
  assert.equal(calls, 1)
  assert.match(buildContext(bot, memory, messages, options).system, /gallery_19/)
  const few = { ...saved, images: saved.images.slice(0, 2) }
  assert.doesNotMatch(buildContext(few, memory, messages, options).system, /gallery_/)
  assert.throws(
    () => buildContext(saved, memory, messages, { ...options, contextSize: 10 }),
    /이미지 출력 규칙.*전송을 중단/,
  )
})

test('the mandatory rule table evaluates named variables without leaking unhandled directives', () => {
  const prompt =
    '@@depth 0\n{{#when::{{or::{{equal::{{getvar::a}}::1}}::{{equal::{{getvar::b}}::1}}}}}}' +
    '{{USER}}와 {{ChAr}}\n' +
    table +
    '{{/when}}'
  const work = { ...bot, prompt, autoImageKeys: false }
  const settings = { ...options, loreVariables: { a: '0', b: '1' } }
  const input = buildContext(work, memory, messages, settings)
  assert.ok(input.system.endsWith('방문객와 복도\n' + table))
  assert.doesNotMatch(input.system, /@@depth|{{|}}/)
  assert.throws(() => buildContext(work, memory, messages, options), /변수/)
  assert.throws(
    () => buildContext({ ...work, prompt: '{{unknown::test}}' }, memory, messages, settings),
    /지원하지/,
  )
  assert.equal(work.prompt, prompt)
})
