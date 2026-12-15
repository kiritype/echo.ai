import test from 'node:test'
import assert from 'node:assert/strict'
import type { Bot, Memory, Turn } from '../shared.ts'
import { defaultPrompts } from '../shared.ts'
import { buildContext, extractionPrompt, mergeExtraction, participants } from '../server/memory.ts'
import { botSchema } from '../server/schema.ts'

const bot: Bot = {
  id: '42dcee63-d744-45fd-8e72-1437f1fb687d',
  title: '안개 항구',
  description: '',
  cover: '',
  tags: [],
  prompt: '{{char}}의 시점에서 {{user}}와 대화한다.',
  greeting: '안녕, {{user}}.',
  characters: [
    { id: '1', name: '노아', description: '등대지기', avatar: '' },
    { id: '2', name: '연', description: '선장', avatar: '' },
  ],
  lore: [
    { id: 'l1', title: '항구', content: '새벽에는 안개가 낀다.', always: true, enabled: true, keywords: [] },
    {
      id: 'l2',
      title: '등대',
      content: '{{char}}가 살던 곳.',
      always: false,
      enabled: true,
      keywords: ['등대'],
    },
    { id: 'l3', title: '바위', content: '비공개', always: true, enabled: false, keywords: ['등대'] },
    { id: 'l4', title: '비밀', content: '기밀', always: false, enabled: true, keywords: ['금고', ''] },
  ],
  images: [{ id: 'i', name: '밤', url: 'private-image-url' }],
  components: [{ id: 'c', name: 'Status', code: 'private-source', description: '체력' }],
}
const memory: Memory = {
  summary: '맑은 아침에 도착했다.',
  facts: [
    { id: 'f1', content: '배를 탄다.', keywords: ['배'], pinned: true },
    { id: 'f2', content: '빨간 불빛.', keywords: ['LIGHT'], pinned: false },
    { id: 'f3', content: '먼 기억.', keywords: ['cat'], pinned: false },
  ],
  relations: [{ id: 'r1', from: '노아', to: '연', label: '동료', detail: '함께 일한다.' }],
}
const options = { userName: '유진', persona: '여행가', contextSize: 4096 }
// Deliberately smaller than the app's 1,024-token minimum to exercise context trimming.
const tightBudget = { ...options, platformPrompt: '장면을 이어 가세요.', contextSize: 600 }
const user = (content: string): Turn => ({ role: 'user', content })
const assistant = (content: string): Turn => ({ role: 'assistant', content })

test('injects cast, persona, summary, directional relationships, local image names and JSX contracts', () => {
  const turns = [assistant(bot.greeting), user('등대에서 만나자.')]
  const { system, messages } = buildContext(bot, memory, turns, options)
  for (const key of [
    '노아의 시점에서 유진',
    '선장',
    '여행가',
    memory.summary,
    '동료',
    '함께 일한다.',
    '안녕, 유진.',
    '노아가 살던 곳.',
    '![밤](asset:밤)',
    '독립된 줄이나 JSX 코드 블록',
    'Status',
    '체력',
  ]) {
    assert.ok(system.includes(key), key)
  }
  assert.doesNotMatch(system, /private-|비공개|기밀/)
  assert.deepEqual(messages, [turns[1]])
})

test('scene guidance precedes the story, keeps short inputs intact and stays out of extraction', () => {
  const { platformPrompt } = defaultPrompts
  const story = { ...bot, prompt: '두 문단으로 쓰고 끝에 <Status value={5} />를 붙이세요.' }
  for (const input of ['응', '한 줄로 답해 줘.']) {
    const turns = [user(input)]
    const context = buildContext(story, memory, turns, options)
    assert.ok(context.system.startsWith(platformPrompt + '\n\n' + story.prompt))
    assert.match(context.system, /사용자가 요청한 분량.*우선/)
    assert.match(context.system, /한마디.*지문과 대사.*5~8문단/)
    assert.match(context.system, /12~18문단/)
    assert.doesNotMatch(platformPrompt, /\{\{(?:#|getglobalvar::|random::)|<Thoughts>/i)
    assert.match(context.system, /작품의 호출 형식.*우선/)
    assert.doesNotMatch(context.system, /<Status \/>/)
    assert.deepEqual(context.messages, turns)
    for (const custom of ['', '간결한 문체']) {
      const overridden = buildContext(story, memory, turns, { ...options, platformPrompt: custom })
      assert.ok(overridden.system.startsWith(custom || story.prompt))
      assert.doesNotMatch(overridden.system, /5~8문단/)
    }
    assert.doesNotMatch(extractionPrompt(story, memory, turns, options.userName).system, /5~8문단/)
  }
})

test('scans the latest four messages and preserves pinned memories, Korean suffixes and Latin word boundaries', () => {
  const turns = [user('금고'), assistant('등대는?'), user('education'), assistant('light!'), user('봐!')]
  const result = buildContext(bot, memory, turns, options)
  assert.deepEqual(result.activatedLore, ['l1', 'l2'])
  assert.deepEqual(result.activatedFacts, ['f1', 'f2'])
  assert.doesNotMatch(result.system, /먼 기억|기밀/)
  assert.deepEqual(result.messages, turns)
})

test('a short scene fits the minimum chat budget with the built-in platform prompt', () => {
  const turn = user('응')
  const result = buildContext(bot, memory, [turn], { ...options, contextSize: 1024 })
  assert.ok(result.system.startsWith(defaultPrompts.platformPrompt))
  assert.deepEqual(result.messages, [turn])
  assert.deepEqual(result.activatedCharacters, ['1', '2'])
  assert.ok(result.estimatedTokens <= 1024)
})

test('drops oversized optional context and oldest exchanges without splitting user/assistant pairs', () => {
  const turns = [
    user('낡은'.repeat(600)),
    assistant('오래된 응답'),
    user('최근'),
    assistant('응답'),
    user('등대'),
  ]
  const huge = { ...bot, lore: [...bot.lore, { ...bot.lore[0], id: 'tooBig', content: '과'.repeat(5000) }] }
  const result = buildContext(huge, memory, turns, tightBudget)
  assert.deepEqual(result.messages, turns.slice(-3))
  assert.ok(result.estimatedTokens <= tightBudget.contextSize)
  assert.deepEqual(result.activatedLore, ['l1', 'l2'])
  assert.throws(() => buildContext(bot, memory, [user('가'.repeat(5000))], options), /컨텍스트/)
})

test('session history limit keeps the latest user input and uses the original trigger window', () => {
  const turns = [
    assistant(bot.greeting),
    user('처음'),
    assistant('등대'),
    user('다음'),
    assistant('두 번째'),
    user('지금'),
  ]
  const one = buildContext(bot, memory, turns, { ...options, historyTurns: 1 })
  assert.deepEqual(one.messages, turns.slice(-3))
  const none = buildContext(bot, memory, turns, { ...options, historyTurns: 0 })
  assert.deepEqual(none.messages, turns.slice(-1))
  assert.deepEqual(none.activatedLore, ['l1', 'l2'])
  assert.doesNotMatch(none.system, /\[첫 대사\]|안녕, 유진/)
  const first = buildContext(bot, memory, [turns[0], turns[1]], { ...options, historyTurns: 0 })
  assert.match(first.system, /안녕, 유진/)
})

test('session limits count rendered lore characters and unpinned facts only, newest wins ties', () => {
  const records: Memory = {
    ...memory,
    facts: [
      ...memory.facts,
      { id: 'recent', content: '새 단서', keywords: ['LIGHT'], pinned: false },
      { id: 'extra', content: '배경의 단서', keywords: [], pinned: false },
    ],
  }
  const turns = [user('등대, light')]
  const result = buildContext(bot, records, turns, {
    ...options,
    factLimit: 1,
    loreBudget: bot.lore[0].content.length,
  })
  assert.deepEqual(result.activatedFacts, ['f1', 'recent'])
  assert.deepEqual(result.activatedLore, ['l1'])
  const none = buildContext(bot, records, turns, { ...options, factLimit: 0, loreBudget: 0 })
  assert.deepEqual(none.activatedLore, [])
  assert.deepEqual(none.activatedFacts, ['f1'])
  assert.doesNotMatch(none.system, /새 단서|배경의 단서|빨간 불빛|살던 곳/)
})

test('interior image references escape spaces and unpaired brackets for Markdown', () => {
  const picture = { ...bot, images: [{ id: 'a', name: '밤 산책(', url: '/art/night.webp' }] }
  const result = buildContext(picture, memory, [user('밤')], options)
  assert.ok(result.system.includes('![밤 산책(](asset:밤%20산책%28)'))
})

test('Asset galleries use one coded example per active character and preserve ordinary image hints', () => {
  const photo = (name: string, characterId?: string, description?: string) => ({
    id: name,
    name,
    url: '/uploads/private.webp',
    characterId,
    description,
  })
  const gallery = Array.from({ length: 100 }, (_, i) => photo('C001_012_' + String(i).padStart(3, '0'), '1'))
  const others = [
    photo('C002_003_007', '2'),
    photo('C002_004_009', '2'),
    photo('C001_007_111', '1', '새벽 장면'),
    photo('C001_9_9', '1'),
    photo('C003_002_008'),
  ]
  const story: Bot = {
    ...bot,
    characters: [bot.characters[0], { ...bot.characters[1], always: false }],
    components: [{ ...bot.components[0], name: 'Asset' }],
    images: [...gallery, ...others],
  }
  const quiet = buildContext(story, memory, [user('안녕')], options)
  const compact = { ...story, images: [gallery[0], ...others] }
  assert.deepEqual(quiet, buildContext(compact, memory, [user('안녕')], options))
  assert.match(quiet.system, /<Asset c="C001" o="012" e="000" \/>/)
  assert.doesNotMatch(quiet.system, /C001_012_|C002|private-/)
  assert.match(quiet.system, /asset:C001_007_111.*새벽 장면/)
  assert.match(quiet.system, /asset:C001_9_9/)
  assert.match(quiet.system, /asset:C003_002_008/)
  const active = buildContext(story, memory, [user('연에게 물어봐')], options)
  assert.equal(active.system.match(/<Asset c=/g)?.length, 2)
  assert.match(active.system, /<Asset c="C002" o="003" e="007" \/>/)
  const fallback = buildContext({ ...compact, components: bot.components }, memory, [], options)
  assert.match(fallback.system, /asset:C001_012_000/)
  assert.doesNotMatch(fallback.system, /<Asset/)
})

test('gallery prompts pair local keys with scene descriptions, without exposing file paths', () => {
  const images = [
    {
      id: 'dock',
      name: '부두_밤',
      url: '/uploads/private-dock.webp',
      description: '{{char}}와\n  밤에 항구에 도착할 때',
    },
    { id: 'sky', name: 'sky-2', url: '/art/private-sky.webp' },
  ]
  const picture = botSchema.parse({ ...bot, lore: [], images })
  assert.deepEqual(picture.images, images)
  const { system } = buildContext(picture, memory, [user('도착했다.')], options)
  assert.match(system, /\{\{img::부두_밤\}\}.*!\[부두_밤\]\(asset:부두_밤\).*노아와 밤에 항구에 도착할 때/)
  assert.ok(system.includes('{{img::sky-2}}'))
  assert.doesNotMatch(system, /private-|\.webp|undefined/)
  const long = { ...images[0], description: '가'.repeat(2000) }
  const largeGallery = { ...picture, images: [long, images[1]] }
  assert.ok(botSchema.safeParse(largeGallery).success)
  assert.equal(
    botSchema.safeParse({ ...picture, images: [{ ...long, description: long.description + '나' }] }).success,
    false,
  )
  const limited = buildContext(largeGallery, memory, [user('새벽')], tightBudget)
  assert.doesNotMatch(limited.system, /부두_밤/)
  assert.ok(limited.system.includes('{{img::sky-2}}'))
  assert.ok(limited.estimatedTokens <= tightBudget.contextSize)
})

test('gallery shorthand follows Markdown image resolution and leaves JSX and code intact', async (t) => {
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { richBlocks, resolveLocalImage } = await vite.ssrLoadModule('/src/RichText.tsx')
  const blocks = (source: string) => richBlocks(source, bot.components)
  const shorthand = '{{img::부두_밤}}'
  assert.deepEqual(blocks('새벽 ' + shorthand), blocks('새벽 ![부두_밤](asset:부두_밤)'))
  const src = blocks(shorthand)[0].html.match(/<img src="([^"]+)"/)[1]
  const image = { id: 'a', name: '부두_밤', url: '/uploads/4a-b.webp' }
  assert.deepEqual(resolveLocalImage(src, [image]), image)
  assert.equal(resolveLocalImage(src, []), undefined)
  const linked = [{ path: '이슬/평상시 (기본).png', url: image.url }]
  for (const prefix of [
    '/images/',
    'http://127.0.0.1:3321/images/',
    'http://localhost:44000/images/',
    'asset:',
  ]) {
    const markdown = '![](' + prefix + '이슬/평상시%20%28기본%29.png)'
    const url = blocks(markdown)[0].html.match(/<img src="([^"]+)"/)[1]
    assert.equal(resolveLocalImage(url, [], linked)?.url, image.url)
    assert.equal(resolveLocalImage(url, [image]), undefined)
    assert.equal(resolveLocalImage(url, [], [{ ...linked[0], url: 'https://example.org/x.webp' }]), undefined)
  }
  assert.equal(resolveLocalImage('https://example.org/images/' + linked[0].path, [], linked), undefined)
  for (const url of [
    'https://example.org/x.webp',
    '//example.org/x.webp',
    '/uploads/../x.webp',
    '/api/library',
  ]) {
    assert.equal(resolveLocalImage(src, [{ ...image, url }]), undefined)
    assert.equal(resolveLocalImage(url, [image]), undefined)
  }
  for (const text of [
    '{{img::https://example.org}}',
    '`{{img::부두_밤}}`',
    '```\n{{img::부두_밤}}\n```',
    '<code>{{img::부두_밤}}</code>',
  ]) {
    assert.doesNotMatch(blocks(text)[0].html, /<img\b/)
  }
  const widget = '<Status label="{{img::부두_밤}}" />'
  assert.deepEqual(blocks(widget), [{ jsx: widget }])
})

test('extraction receives oldest unseen messages that fit, with no code, lore, or chat instructions', () => {
  const turns = [user('첫 요청'), assistant('첫 응답'), user('가'.repeat(2500))]
  const result = extractionPrompt(bot, memory, turns, '유진', 1600)
  assert.equal(result.consumed, 2)
  assert.equal(result.messages.length, 1)
  assert.equal(result.messages[0].role, 'user')
  assert.match(result.messages[0].content, /첫 요청.*첫 응답/s)
  assert.match(result.messages[0].content, /맑은 아침/)
  assert.doesNotMatch(result.messages[0].content, /private-|새벽에는|시점에서|가가가/)
  assert.throws(() => extractionPrompt(bot, memory, turns.slice(-1), '유진', 1600), /컨텍스트/)
})

test('default recording instructions leave space for a short exchange and prior evidence at minimum input', () => {
  const turns = [user('노아가 건넨 편지를 펼친다.'), assistant('연은 봉투를 살폈다.')]
  const { memoryPrompt, relationPrompt } = defaultPrompts
  for (const summaryLength of [200, 500, 1000]) {
    const { system, messages, consumed } = extractionPrompt(bot, memory, turns, '유진', 1024, {
      summaryLength,
      summaryGuide: '',
    })
    assert.equal(consumed, turns.length)
    const rendered = memoryPrompt.replace('{{length}}', String(summaryLength))
    assert.ok(system.startsWith(rendered + '\n' + relationPrompt))
    assert.doesNotMatch(system, /{{|<\|im_/)
    const data = JSON.parse(messages[0].content)
    assert.deepEqual(data.turns, turns)
    assert.equal(data.previousSummary, memory.summary)
    assert.equal(data.previousFacts[0].content, memory.facts[0].content)
    assert.equal(data.previousRelations[0].detail, memory.relations[0].detail)
  }
})

test('summary guide and requested length apply to the current extraction only and count toward its budget', () => {
  const guide = { summaryLength: 320, summaryGuide: '약속을 시간순으로 정리하세요.' }
  const result = extractionPrompt(bot, memory, [user('안녕')], '유진', 1024, guide)
  assert.match(result.system, /320자/)
  assert.ok(result.system.includes(guide.summaryGuide))
  assert.doesNotMatch(extractionPrompt(bot, memory, [user('안녕')], '유진').system, /시간순/)
  assert.throws(
    () =>
      extractionPrompt(bot, memory, [user('안녕')], '유진', 1024, {
        ...guide,
        summaryGuide: '가'.repeat(1100),
      }),
    /컨텍스트/,
  )
})

test('JSX props do not activate lore or become relationship evidence', () => {
  const turns: Turn[] = [
    { role: 'user', content: '안녕\n\n```jsx\n<Status label="등대" />\n```\n\n<Status label="금고" />' },
  ]
  const prompt = extractionPrompt(bot, memory, turns, '유진')
  assert.equal(JSON.parse(prompt.messages[0].content).turns[0].content, '안녕')
  const ctx = buildContext(bot, memory, turns, { userName: '유진', persona: '', contextSize: 2000 })
  assert.deepEqual(ctx.activatedLore, ['l1'])
})

test('multiline widget props stay out of recall and extraction for all supported JSX fences', () => {
  for (const [opening, closing] of [
    ['~~~jsx', '~~~'],
    ['``` jsx', '```'],
    ['  ```\tJsX ', '   ````'],
    ['   ~~~~ JSX', ' ~~~~'],
  ]) {
    const turns = [
      assistant(['시작', opening, '<Status', '  label="등대 금고 light"', '/>', closing, '끝'].join('\r\n')),
    ]
    const systemInput = JSON.parse(extractionPrompt(bot, memory, turns, '유진').messages[0].content)
    assert.deepEqual(systemInput.turns[0].content.split(/\s+/), ['시작', '끝'])
    const context = buildContext(bot, memory, turns, options)
    assert.deepEqual(context.activatedLore, ['l1'])
    assert.deepEqual(context.activatedFacts, ['f1'])
  }
})

test('literal code examples and incomplete JSX fences keep their surrounding dialogue', () => {
  for (const text of [
    '~~~markdown\n<Status label="등대" />\n~~~\n다음 이야기',
    '````jsx\n<Status />\n```\n다음 이야기',
    '```jsx\n<Status />\n~~~\n다음 이야기',
  ]) {
    const prompt = extractionPrompt(bot, memory, [user(text)], '유진')
    assert.equal(JSON.parse(prompt.messages[0].content).turns[0].content, text)
  }
})

test('only a bot with no cast uses its title as a relationship endpoint', () => {
  for (const example of [bot, { ...bot, characters: [] }]) {
    const people = participants(example, '유진')
    const request = extractionPrompt(example, memory, [user('안녕')], '유진')
    assert.deepEqual(JSON.parse(request.messages[0].content).participants, people)
    assert.deepEqual(people, example.characters.length ? ['유진', '노아', '연'] : ['유진', '안개 항구'])
    const raw = JSON.stringify({ relations: [{ from: '유진', to: example.title, label: '동료' }] })
    assert.equal(mergeExtraction(memory, raw, people).relations.length, example.characters.length ? 1 : 2)
  }
})

test('structured extraction preserves absent records, facts, pins and IDs and only updates the named direction', () => {
  const proposal = {
    summary: ' ',
    facts: [
      { id: 'f1', content: ' 배를 탄다. ', pinned: false },
      { id: 'f1', content: '새 일지', pinned: true, keywords: ['일지', '일지', ' '] },
    ],
    relations: [
      { from: '노아', to: '연', label: '친구' },
      { from: '연', to: '노아', label: '라이벌' },
      { from: '노아', to: '유령', label: '추측' },
    ],
  }
  const next = mergeExtraction(memory, '```json\n' + JSON.stringify(proposal) + '\n```', ['노아', '연'])
  assert.equal(next.summary, memory.summary)
  assert.deepEqual(next.facts.slice(0, 3), memory.facts)
  assert.equal(next.facts.length, 4)
  assert.notEqual(next.facts[3].id, 'f1')
  assert.equal(next.facts[3].pinned, false)
  assert.deepEqual(next.facts[3].keywords, ['일지'])
  assert.equal(next.relations.length, 2)
  assert.deepEqual(next.relations[0], { ...memory.relations[0], label: '친구' })
  assert.equal(next.relations[1].label, '라이벌')
  assert.equal(memory.relations[0].label, '동료')
  assert.deepEqual(mergeExtraction(next, '{"summary":"새 기록","facts":[],"relations":[]}'), {
    ...next,
    summary: '새 기록',
  })
})

test('rejects malformed and wrong-shaped model output instead of clobbering memory', () => {
  for (const raw of [
    'not JSON',
    'null',
    '[]',
    '{}',
    '{"summary":123}',
    '{"facts":"delete"}',
    '{"facts":["unstructured"]}',
    '{"facts":[{"content":"bad","keywords":"a,b"}]}',
    '{"relations":[{"label":"delete"}]}',
  ]) {
    assert.throws(() => mergeExtraction(memory, raw), /기억/)
  }
})

test('character scans count user exchanges independently of the sent history and four-message lore scan', () => {
  const guest = { ...bot.characters[0], always: false, keywords: ['Captain', '검은 고양이'] }
  function active(messages: Turn[], scanTurns?: number, includeOpening?: boolean) {
    const characters = [{ ...guest, scanTurns, includeOpening }, bot.characters[1]]
    const context = buildContext({ ...bot, characters }, memory, messages, { ...options, historyTurns: 0 })
    return context.activatedCharacters
  }
  assert.deepEqual(buildContext(bot, memory, [], options).activatedCharacters, ['1', '2'])
  assert.deepEqual(active([user('노아를 만났다.')], 1), ['1', '2'])
  assert.deepEqual(active([user('captainship')]), ['2'])
  assert.deepEqual(active([user('검은   고양이를 봤어')]), ['1', '2'])
  const exchanges = [user('ＣＡＰＴＡＩＮ'), assistant('둘'), user('셋'), assistant('넷'), user('다섯')]
  assert.deepEqual(active(exchanges), ['1', '2'])
  assert.deepEqual(active(exchanges, 2), ['2'])
  assert.deepEqual(active([...exchanges, assistant('끝'), user('다시')]), ['2'])
  assert.deepEqual(active([user('시작'), assistant('노아')], 1), ['1', '2'])
  assert.deepEqual(active([user('시작'), assistant('노아'), user('끝')], 1), ['2'])
  const opening = [assistant('노아'), user('첫째'), assistant('네'), user('둘째')]
  assert.deepEqual(active(opening), ['1', '2'])
  assert.deepEqual(active(opening, 2), ['2'])
  assert.deepEqual(active(opening, 3, false), ['2'])
  // An edited first message can contain a macro that is expanded in the sent scene.
  assert.deepEqual(active([assistant('안녕, {{CHAR}}.'), user('안녕')]), ['1', '2'])
  assert.deepEqual(active([assistant('안녕, {{CHAR}}.'), user('안녕')], 3, false), ['2'])
  assert.deepEqual(active([user('리터럴 {{CHAR}}')]), ['2'])
  assert.deepEqual(active([user('~~~jsx\n<Status label="노아" />\n~~~\n<Status label="Captain" />')]), ['2'])
  const backlog = Array.from({ length: 19 }, () => [user('안녕'), assistant('응')]).flat()
  assert.deepEqual(active([user('노아'), assistant('네'), ...backlog], 20), ['1', '2'])
  assert.deepEqual(active([user('노아'), assistant('네'), ...backlog, user('끝')], 20), ['2'])
})

test('matching profiles fit in cast order without displacing mandatory profiles or exposing skipped images', () => {
  const guest = { ...bot.characters[0], always: false }
  const story: Bot = {
    ...bot,
    characters: [
      guest,
      { ...guest, id: 'big', description: '비밀'.repeat(2000) },
      bot.characters[1],
      { ...guest, id: 'last', name: '유나', description: '탐험가' },
    ],
    images: [
      ...bot.images,
      { ...bot.images[0], id: 'a', name: '전용', characterId: '1' },
      { ...bot.images[0], id: 'b', name: '숨김', characterId: 'big' },
    ],
  }
  const context = buildContext(story, memory, [user('노아와 유나')], tightBudget)
  assert.deepEqual(context.activatedCharacters, ['1', '2', 'last'])
  assert.ok(context.estimatedTokens <= tightBudget.contextSize)
  assert.match(context.system, /등대지기.*선장.*탐험가/s)
  assert.match(context.system, /asset:전용/)
  assert.doesNotMatch(context.system, /asset:숨김|비밀비밀/)
  const quiet = buildContext(story, memory, [user('안녕')], options)
  assert.deepEqual(quiet.activatedCharacters, ['2'])
  assert.match(quiet.system, /asset:밤/)
  assert.doesNotMatch(quiet.system, /asset:전용|등대지기/)
})

test('disabled profiles and their relationships stay out of both models without deleting memories', () => {
  const cast = [{ ...bot.characters[0], enabled: false }, bot.characters[1]]
  const story = { ...bot, characters: cast }
  const turns = [user('노아와 연은?')]
  const context = buildContext(story, memory, turns, options)
  assert.deepEqual(context.activatedCharacters, ['2'])
  assert.match(context.system, /연의 시점/)
  assert.doesNotMatch(context.system, /등대지기|함께 일한다/)
  assert.deepEqual(context.messages, turns)
  const spec = extractionPrompt(story, memory, turns, '유진', 4096, {
    summaryLength: 200,
    summaryGuide: '{{char}}에게 집중',
  })
  assert.match(spec.system, /연에게 집중/)
  const payload = JSON.parse(spec.messages[0].content)
  assert.deepEqual(payload.participants, ['유진', '연'])
  assert.deepEqual(payload.previousRelations, [])
  const raw = '{"relations":[{"from":"연","to":"노아","label":"친구"}]}'
  assert.deepEqual(mergeExtraction(memory, raw, participants(story, '유진')), memory)
  assert.match(buildContext(bot, memory, turns, options).system, /함께 일한다/)
  const muted = { ...bot, characters: cast.map((c) => ({ ...c, enabled: false })) }
  assert.deepEqual(participants(muted, '유진'), ['유진'])
  const fallback = buildContext(muted, memory, turns, options)
  assert.deepEqual(fallback.activatedCharacters, [])
  assert.match(fallback.system, /안개 항구의 시점/)
})

test('a starting relationship graph recalls active, recently named and user links only', () => {
  const story: Bot = {
    ...bot,
    characters: [
      { ...bot.characters[0], always: false, keywords: ['감시인'], scanTurns: 1 },
      { ...bot.characters[1], always: false },
      { id: '3', name: '미루', description: '항해사', avatar: '' },
      { id: '4', name: '하늘', description: '기사', avatar: '', enabled: false },
    ],
    initialRelations: [{ fromId: '1', toId: '2', label: '동료', detail: '서로 돕는다.' }],
  }
  const current: Memory = {
    ...memory,
    relations: [
      { ...memory.relations[0], label: '경쟁자' },
      { id: 'r2', from: '연', to: '미루', label: '동업자', detail: '' },
      { id: 'r3', from: '유진', to: '연', label: '이웃', detail: '' },
      { id: 'r4', from: '미루', to: '하늘', label: '가족', detail: '' },
    ],
  }
  const quiet = buildContext(story, current, [user('하늘은?')], options)
  assert.deepEqual(quiet.activatedCharacters, ['3'])
  assert.match(quiet.system, /동업자/)
  assert.match(quiet.system, /이웃/)
  assert.doesNotMatch(quiet.system, /경쟁자|가족|서로 돕는다/)
  const alias = buildContext(story, current, [user('감시인이 왔어')], options)
  assert.deepEqual(alias.activatedCharacters, ['1', '3'])
  assert.match(alias.system, /노아 → 연 · 경쟁자/)
  assert.doesNotMatch(alias.system, /서로 돕는다/)
  const recent = [user('노아에게 물어봐'), assistant('알았어'), user('좋아')]
  const remembered = buildContext(story, current, recent, { ...options, historyTurns: 0 })
  assert.deepEqual(remembered.activatedCharacters, ['3'])
  assert.match(remembered.system, /경쟁자/)
  const stale = [...recent, assistant('응'), user('다음')]
  assert.doesNotMatch(buildContext(story, current, stale, options).system, /경쟁자/)
  for (const initialRelations of [undefined, []]) {
    const legacy = buildContext({ ...story, initialRelations }, current, [], options)
    assert.match(legacy.system, /경쟁자/)
    assert.doesNotMatch(legacy.system, /가족/)
  }
})
test('recovered display-only JSON cannot introduce new memory or trigger a lore keyword', () => {
  const turns = [assistant(`시작\n<Status data='{"text":"등대 금고 light"} />\n끝`)]
  const data = JSON.parse(extractionPrompt(bot, memory, turns, '유진').messages[0].content)
  assert.equal(data.turns[0].content, '시작\n끝')
  assert.deepEqual(buildContext(bot, memory, turns, options).activatedLore, ['l1'])
})
