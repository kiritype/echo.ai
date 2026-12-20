import test from 'node:test'
import assert from 'node:assert/strict'
import type { Bot, Memory, Turn } from '../shared/types.ts'
import { buildContext } from '../server/memory/memory.ts'
import { extractionPrompt } from '../server/memory/extraction.ts'

const story: Bot = {
  id: 'c8c74225-b97e-499f-b5f2-95dc9d87eff4',
  title: '심야열차',
  description: '',
  prompt: '한국어로 진행하세요.',
  greeting: '',
  tags: [],
  cover: '',
  images: [],
  characters: [{ id: 'p', name: '하늘', avatar: '', description: '역무원', always: false }],
  components: ['Board', 'Notice'].map((name) => ({
    id: name,
    name,
    code: 'function ' + name + '(){return <div/>}',
    description: '',
  })),
  stateWidget: { name: 'Board', keywordProps: ['line', 'zone'] },
  lore: ['역', '@노선_1', '@노선_13', '@푸른 정원', '@기타'].map((key, i) => ({
    id: String(i),
    keywords: [key],
    title: '안내' + i,
    content: '정보' + i,
    enabled: true,
    always: false,
  })),
}
const memory: Memory = {
  facts: [{ id: 'f', keywords: ['@노선_13'], content: '사실', pinned: false }],
  relations: [],
  summary: '',
}
const options = {
  userName: '나',
  persona: '',
  contextSize: 4000,
  platformPrompt: '',
}
const user = (content: string): Turn => ({ role: 'user', content })
const reply = (content: string): Turn => ({ role: 'assistant', content })
const first = reply('<Board line="@노선_1" />')
const next = reply('도착했다.\n<Board line="하늘 역 (@노선_13)"\n zone={\'@푸른  정원\'} note="@기타" />')

test('turn four finds ordinary lore in the latest registered status after the first input expires', () => {
  const current: Bot = {
    ...story,
    components: [{ ...story.components[0], name: 'StatusBoard' }, story.components[1]],
    stateWidget: undefined,
    lore: ['달빛역', '야간', '은하', 'mode', '하늘'].map((key, i) => ({
      ...story.lore[i],
      keywords: [key],
      scanTurns: 3,
      includeOpening: false,
    })),
  }
  const turns = [
    user('은하'),
    reply('<StatusBoard place="은하" />'),
    user('이동'),
    reply('출발했다.'),
    user('계속'),
    reply(`<StatusBoard data='{"mode":"야간","route":["달빛역"]}' />\n<Notice label="하늘" />`),
    user('다음'),
  ]
  const ctx = buildContext(current, memory, turns, options)
  assert.deepEqual(
    ctx.loreReport.included.map(({ id, trigger }) => [id, trigger]),
    [
      ['0', 'state'],
      ['1', 'state'],
    ],
  )
  assert.deepEqual(ctx.activatedCharacters, [])
  assert.deepEqual(ctx.messages, turns)
  assert.doesNotMatch(JSON.stringify(ctx.loreReport), /달빛역|야간/)
})

test('opening search can be disabled for lore while keeping the greeting and character search', () => {
  const turns = [reply('역에서 하늘이 마중 나온다.'), user('다음')]
  const current = { ...story, loreIncludeOpening: false }
  const ctx = buildContext(current, memory, turns, options)
  assert.deepEqual(ctx.activatedLore, [])
  assert.deepEqual(ctx.activatedCharacters, ['p'])
  assert.match(ctx.system, /마중 나온다/)
  assert.deepEqual(buildContext(story, memory, turns, options).activatedLore, ['0'])
  assert.deepEqual(buildContext(current, memory, [...turns, reply('역에 도착')], options).activatedLore, [
    '0',
  ])
})

test('a longer name only suppresses overlapping mentions when the work opts in', () => {
  const characters = [
    { ...story.characters[0], name: '김하늘', keywords: ['밤하늘', '역장'] },
    { ...story.characters[0], id: 'q', name: '하늘', keywords: ['하늘에게', '역장'] },
  ]
  const plain = { ...story, characters }
  const current = { ...plain, preferLongerNames: true }
  const scene = [user('김하늘과 밤하늘을 보자.')]
  assert.deepEqual(buildContext(plain, memory, scene, options).activatedCharacters, ['p', 'q'])
  assert.deepEqual(buildContext(current, memory, scene, options).activatedCharacters, ['p'])
  for (const text of ['김하늘과 하늘에게', '밤하늘 아래 하늘', '역장']) {
    const ctx = buildContext(current, memory, [user(text)], options)
    assert.deepEqual(ctx.activatedCharacters, ['p', 'q'])
  }
  const hidden = { ...current, characters: [{ ...characters[0], enabled: false }, characters[1]] }
  assert.deepEqual(buildContext(hidden, memory, scene, options).activatedCharacters, [])
})

test('shared image lists preserve individual directions and exclude unselected cast galleries', () => {
  const shared = Array.from({ length: 22 }, (_, i) => ({
    id: String(i),
    name: '장소' + i,
    url: '/art/local.webp',
  }))
  const images = [
    ...shared,
    { ...shared[0], name: '영수증', description: '표를 산 직후' },
    { ...shared[0], name: '인사', characterId: 'p' },
  ]
  const ctx = buildContext({ ...story, images }, memory, [user('출발')], options)
  assert.match(ctx.system, /장소0, 장소1, /)
  assert.match(ctx.system, /장소21/)
  assert.match(ctx.system, /영수증.*표를 산 직후/)
  assert.doesNotMatch(ctx.system, /인사/)
})

test('only configured props recall codes and ordinary lore without changing narrative or memory', () => {
  const turns = [user('시작'), first, user('이동'), next, user('다음')]
  const ctx = buildContext(story, memory, turns, options)
  assert.deepEqual(ctx.activatedLore, ['2', '3', '0'])
  assert.ok(ctx.loreReport.included.every((entry) => entry.trigger === 'state'))
  assert.deepEqual(ctx.activatedFacts, [])
  assert.deepEqual(ctx.activatedCharacters, [])
  assert.deepEqual(ctx.messages, turns)
  assert.doesNotMatch(ctx.system, /@노선|@푸른/)
  const recorded = extractionPrompt(story, memory, turns, options.userName)
  assert.doesNotMatch(recorded.messages[0].content, /@노선|@푸른|@기타/)
  for (const bot of [
    { ...story, stateWidget: undefined },
    { ...story, components: [] },
  ]) {
    assert.deepEqual(buildContext(bot, memory, turns, options).activatedLore, [])
  }
})

test('a branch reads only its most recent valid assistant call, even beyond the history window', () => {
  const earlier = [user('시작'), first, user('이동')]
  const later = [...earlier, next, user('오후'), reply('곧 출발'), user('계속')]
  const bad = reply('<Board line="@기타" calculate={notAllowed()} />')
  const other = reply('<Notice line="@기타" />')
  const draft = user('<Board line="@기타" />')
  const inspect = (turns: Turn[]) => buildContext(story, memory, turns, { ...options, historyTurns: 0 })
  const ctx = inspect([...later, bad, user('안녕'), other, draft])
  assert.deepEqual(ctx.activatedLore, ['2', '3'])
  assert.match(ctx.system, /"line":"하늘 역 \(@노선_13\)"/)
  assert.deepEqual(ctx.messages, [draft])
  assert.deepEqual(inspect(earlier).activatedLore, ['1'])
  assert.deepEqual(inspect([...earlier, reply('<Board line="대기" />')]).activatedLore, [])
  assert.deepEqual(inspect([...earlier, reply('<Board line={["@기타"]} />')]).activatedLore, ['4'])
  assert.deepEqual(inspect([...earlier, reply('<Board zone="@푸른 정원사" />')]).activatedLore, [])
  assert.deepEqual(inspect([user('@노선_13')]).activatedLore, ['2'])
})

test('selected fields also read data properties and supported repairs without leaking other props', () => {
  for (const source of [
    `<Board data='{"line":"@노선_13","note":"역"}' />`,
    `<Board data='{"line":"@노선_13","note":"역"} />`,
    `<Board data={{line:"@노선_13",note:"역"}} />`,
    `~~~jsx\n<Board line="@노선_13" note="역" />;\n~~~`,
  ]) {
    const ctx = buildContext(
      story,
      memory,
      [user('가'), first, user('나'), reply(source), user('다')],
      options,
    )
    assert.deepEqual(ctx.activatedLore, ['2'], source)
  }
})

test('malformed status JSON cannot turn field names into keywords', () => {
  for (const keywordProps of [[], ['data', 'zone']]) {
    const current = { ...story, stateWidget: { name: 'Board', keywordProps } }
    const call = reply(`<Board data='{"역":"@기타",}' zone="@노선_1" />`)
    const ctx = buildContext(current, memory, [user('가'), call, user('나')], options)
    assert.deepEqual(ctx.activatedLore, ['1'])
  }
})

test('a status respects the lore window, opening, inverse rule and latest valid assistant state', () => {
  const current = {
    ...story,
    stateWidget: { name: 'Board', keywordProps: [] },
    lore: [
      { ...story.lore[0], scanTurns: 2 },
      { ...story.lore[0], id: 'inverse', inverse: true, scanTurns: 2 },
      { ...story.lore[1], scanTurns: 2 },
      { ...story.lore[0], id: 'no-opening', scanTurns: 2, includeOpening: false },
    ],
  }
  const board = reply('<Board data={{place:"역", code:"@노선_1"}} />')
  const inspect = (turns: Turn[]) => buildContext(current, memory, turns, options).activatedLore
  assert.deepEqual(inspect([board, user('가')]), ['1', '0'])
  const saved = [user('출발'), board]
  assert.deepEqual(inspect([...saved, user('가')]), ['1', '0', 'no-opening'])
  assert.deepEqual(inspect([...saved, user('가'), reply('흐림'), user('나')]), ['inverse'])
  assert.deepEqual(inspect([...saved, user('가'), reply('<Board place="다리" />'), user('역')]), [
    '0',
    'no-opening',
  ])
  assert.deepEqual(inspect([user('가'), reply('<Board place={run()} />'), user(board.content)]), ['inverse'])
  assert.deepEqual(inspect([user('가'), reply('<Board data={{역:5}} />'), user('나')]), ['inverse'])
})

test('closed JSX fences support multiple registered calls and respect the latest one', () => {
  const content = ['~~~ JsX', first.content, '<Notice />', '<Board line="@노선_13" />', '~~~'].join('\r\n')
  const ctx = buildContext(story, memory, [reply(content), user('출발')], options)
  assert.deepEqual(ctx.activatedLore, ['2'])
  assert.equal(ctx.system.match(/@노선_13/g)?.length, 1)
  for (const block of [content.replace('JsX', 'text'), content.slice(0, -3)]) {
    const turns = [
      user('시작'),
      first,
      user('다음'),
      reply(block),
      user('가'),
      reply('나'),
      user('다'),
      reply('라'),
    ]
    assert.deepEqual(buildContext(story, memory, turns, options).activatedLore, ['1'])
  }
})

test('explicit codes, then state, then ordinary mentions consume the same bounded lore budget', () => {
  const turns = [user('시작'), next]
  const limited = { ...options, loreBudget: 3 }
  assert.deepEqual(buildContext(story, memory, [...turns, user('역')], limited).activatedLore, ['2'])
  assert.deepEqual(buildContext(story, memory, [...turns, user('@기타')], limited).activatedLore, ['4'])
  assert.deepEqual(buildContext(story, memory, turns, { ...options, loreBudget: 0 }).activatedLore, [])
  const huge = reply('<Board line="@노선_13" note="' + '가'.repeat(5000) + '" />')
  const ctx = buildContext(story, memory, [user('시작'), huge, user('역')], options)
  assert.ok(ctx.estimatedTokens <= options.contextSize)
  assert.doesNotMatch(ctx.system, /가가가가/)
  assert.deepEqual(ctx.activatedLore, ['2', '0'])
})

test('the second history pass never duplicates the state when an exchange fits after all', () => {
  const turns = [user('가'.repeat(650)), next, user('계속')]
  const ctx = buildContext(story, memory, turns, {
    ...options,
    contextSize: 1050,
  })
  assert.deepEqual(ctx.messages, turns)
  assert.doesNotMatch(ctx.system, /@노선_13/)
  const limit = buildContext(story, memory, turns, {
    ...options,
    contextSize: 500,
  })
  assert.deepEqual(limit.messages, [turns[2]])
  assert.match(limit.system, /@노선_13/)
  assert.ok(limit.estimatedTokens <= 500)
})
