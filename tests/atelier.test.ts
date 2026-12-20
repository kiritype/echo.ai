import assert from 'node:assert/strict'
import test from 'node:test'
import { exportManuscript, importManuscript } from '../server/works/atelier.ts'
import { botSchema, uuidSchema } from '../server/storage/schema.ts'
import { seeds } from '../server/storage/seeds.ts'

const ko = '| 경로 | ID | 이름 | 키워드 | 우선순위 | 항상 넣기 |\n|---|---|---|---|---|---|\n'
const en = '| Path | ID | Name | Keywords | Priority | Always |\n|---|---|---|---|---|---|\n'
const source = seeds[0]

test('AtelierX export contains enabled bodies, alternate openings, JSX and a six-column Korean table', () => {
  const character = { ...source.characters[0], id: 'C042', name: '연우', keywords: ['별', '달, 해', 'a|b'] }
  const lore = { ...source.lore[0], id: 'L101', title: '기차역', keywords: ['열차'], always: false }
  const openings = [{ id: 'scene', title: '눈 오는 날', content: '눈이 쌓였다.\n' }]
  const bot = {
    ...source,
    openings,
    characters: [character, { ...source.characters[1], enabled: false }],
    lore: [lore, { ...lore, id: 'off', enabled: false, content: '보내지 않음' }],
  }
  const files = exportManuscript(bot)
  assert.deepEqual(
    [...files.keys()],
    [
      '메인.md',
      '시작 상황.md',
      '시작 상황/001 눈 오는 날.md',
      '인물/연우.md',
      '세계관/기차역.md',
      'UI/Signal.jsx',
      '_keywords.md',
    ],
  )
  assert.equal(files.get('메인.md'), source.prompt)
  assert.equal(files.get('시작 상황.md'), source.greeting)
  assert.equal(files.get('인물/연우.md'), character.description)
  assert.equal(files.get('UI/Signal.jsx'), source.components[0].code)
  assert.equal(
    files.get('_keywords.md'),
    ko +
      '| 인물/연우.md | C042 | 연우 | 별, "달, 해", a\\|b |  | 예 |\n' +
      '| 세계관/기차역.md | L101 | 기차역 | 열차 |  | 아니요 |\n',
  )
  const restored = importManuscript(files, '복사본')
  assert.ok(uuidSchema.safeParse(restored.id).success)
  assert.notEqual(restored.id, bot.id)
  assert.notEqual(importManuscript(files, '복사본').id, restored.id)
  assert.equal(restored.prompt, bot.prompt)
  assert.equal(restored.greeting, bot.greeting)
  assert.equal(restored.openings?.[0].content, openings[0].content)
  assert.equal(restored.openings?.[0].title, openings[0].title)
  assert.deepEqual(restored.characters, [{ ...character, always: true, enabled: true, avatar: '' }])
  assert.deepEqual(restored.lore, [lore])
  assert.equal(restored.components[0].code, source.components[0].code)
  assert.deepEqual(restored.images, [])
  assert.equal(restored.cover, '')
  assert.equal(restored.sourceId, undefined)
})

test('AtelierX uses linked profiles once and excludes disabled cast and lore', () => {
  const person = { ...source.characters[0], id: 'profile', description: '기존 설정', name: '길잡이' }
  const guest = { ...person, id: 'guest', enabled: false }
  const entry = {
    ...source.lore[0],
    id: 'linked',
    characterId: person.id,
    title: '야간',
    content: '현재 설정',
    keywords: ['심야'],
    always: false,
    enabled: true,
  }
  const story = {
    ...source,
    characters: [person, guest],
    lore: [
      { ...entry, id: 'off', enabled: false, content: '이전 원고' },
      entry,
      { ...entry, id: 'supplement', content: '추가 원고' },
      { ...entry, id: 'muted', characterId: guest.id, content: '꺼진 인물' },
    ],
  }
  const files = exportManuscript(story)
  const imported = importManuscript(files, '복원')
  assert.equal(imported.characters.length, 1)
  assert.equal(imported.characters[0].description, entry.content)
  assert.deepEqual(imported.characters[0].keywords, entry.keywords)
  assert.equal(imported.characters[0].always, false)
  assert.deepEqual(imported.lore.map((row) => row.content), ['추가 원고'])
  assert.doesNotMatch([...files.values()].join('\n'), /기존 설정|이전 원고|꺼진 인물/)
})

test('English table supports arbitrary item folders, quoted commas, escaped bars, BOM and inert JSX source', () => {
  const code = 'throw new Error("do not execute")\nexport default function Weather() { return null }'
  const rows =
    en +
    '| actors/가.md | C075 | 가 | "a, b", a\\|c | 100 | no |\n' +
    '| characters/나.md | | 나 | | | yes |\n| region/역.md | L101 | 역 | 역 | -2 | yes |\n'
  const files = new Map([
    ['MAIN.md', '\uFEFF{{user}}\r\n'],
    ['Start.md', '첫 대사'],
    ['UI/날씨.jsx', code],
    ['region/역.md', '역사'],
    ['characters/나.md', '두 번째'],
    ['actors/가.md', '첫 번째'],
    ['_Keywords.md', '\uFEFF' + rows.replaceAll('\n', '\r\n')],
  ])
  const bot = importManuscript(files, '작품')
  assert.equal(bot.prompt, '{{user}}\r\n')
  assert.equal(bot.greeting, '첫 대사')
  assert.deepEqual(
    bot.characters.map((c) => [c.name, c.always, c.keywords]),
    [
      ['가', false, ['a, b', 'a|c']],
      ['나', true, []],
    ],
  )
  assert.ok(uuidSchema.safeParse(bot.characters[1].id).success)
  assert.equal(bot.lore[0].always, true)
  assert.equal(bot.components[0].name, 'Weather')
  assert.equal(bot.components[0].code, code)
})

test('reserved and colliding Windows names remain separate and cannot create arbitrary paths', () => {
  const lore = ['CON', '바다/숲', '바다:숲', '..\\바다', '가'.repeat(100)].map((title, i) => ({
    ...source.lore[0],
    id: 'L' + i,
    title,
    content: String(i),
  }))
  const files = exportManuscript({ ...source, lore })
  for (const path of files.keys()) {
    assert.doesNotMatch(path, /[\\:*?"<>|]|(^|\/)(?:\.|con\.)/i)
    assert.ok(Buffer.byteLength(path) < 255)
  }
  const bot = importManuscript(files, '작품')
  assert.deepEqual(bot.lore, lore)
  assert.ok(botSchema.safeParse(bot).success)
})

test('generated codes respect later explicit IDs and numbered scenes import in order', () => {
  const lore = ['a'.repeat(36), 'L001', 'b'.repeat(36)].map((id) => ({ ...source.lore[0], id }))
  const files = exportManuscript({ ...source, lore, greeting: '', openings: [] })
  files.set('시작 상황 10.md', '열 번째')
  files.set('시작 상황 2.md', '두 번째')
  const bot = importManuscript(files, '작품')
  assert.deepEqual(
    bot.lore.map(({ id }) => id),
    ['L002', 'L001', 'L003'],
  )
  assert.equal(bot.greeting, '두 번째')
  assert.equal(bot.openings?.[0].content, '열 번째')
})

test('unrelated folders, duplicate main files, unsafe paths and inconsistent metadata are rejected', () => {
  const main: [string, string] = ['메인 프롬프트.md', '본문']
  const index: [string, string] = ['_keywords.md', ko]
  const reject = (...entries: [string, string][]) =>
    assert.throws(() => importManuscript(new Map(entries), '작품'))
  reject(main)
  reject(['readme.md', '메모'], index)
  reject(main, ['_keywords.md', '무관한 파일'])
  reject(main, ['_keywords.md', ko + '| 세계관/없는.md | L1 | 역 | | | 예 |'])
  reject(main, ['_keywords.md', ko + '| ../역.md | L1 | 역 | | | 예 |'])
  reject(main, index, ['main.md', '중복'])
  reject(main, index, ['_KEYWORDS.MD', ko])
  for (const path of ['../a.jsx', 'C:/A.jsx', 'ui/CON.jsx', '.atelierx/Main.jsx', 'readme.md', 'data.bin']) {
    reject(main, index, [path, 'function A() {}'])
  }
  reject(['메인.md', '가'.repeat(100001)], index)
  assert.equal(importManuscript(new Map([main, index]), '작품').greeting, '')
})
