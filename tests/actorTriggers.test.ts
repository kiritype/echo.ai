import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import {
  activationKeywords,
  newActivation,
  type Bot,
  type Character,
  type Memory,
  type Turn,
} from '../shared/types.ts'
import { checkActor, insertActor, type ActorCard } from '../shared/characters/actors.ts'
import { forRoom } from '../shared/characters/cast.ts'
import { characterLabels } from '../shared/characters/characterNames.ts'
import { buildContext } from '../server/memory/memory.ts'
import { extractionPrompt, mergeExtraction } from '../server/memory/extraction.ts'
import { participantDirectory } from '../server/memory/prompt.ts'
import { botSchema } from '../server/storage/schema.ts'
import { exportCharacters, parseCharacters } from '../src/editor/characters/characterFiles.ts'

const profile: Character = {
  id: 'one',
  name: '연우',
  description: '역에서 일한다.',
  avatar: '',
  always: false,
}
const bot: Bot = {
  id: randomUUID(),
  characters: [profile],
  prompt: '낡은 역',
  title: '여행',
  greeting: '',
  lore: [],
  images: [],
  tags: [],
  cover: '',
  description: '',
  components: [],
}
const memory: Memory = { facts: [], summary: '', relations: [] }
const options = { userName: '나', persona: '', contextSize: 6000, historyTurns: 0 }
const user = (content: string): Turn => ({ role: 'user', content })
const reply = (content: string): Turn => ({ role: 'assistant', content })
const active = (story: Bot, ...turns: Turn[]) =>
  buildContext(story, memory, turns, options).activatedCharacters

test('new characters use automatic names, independent keywords and a three-turn window without the opening', () => {
  const person = { ...profile, ...newActivation() }
  const story = { ...bot, characters: [person] }
  assert.equal(person.includeName, true)
  assert.deepEqual(active(story, reply('연우가 왔다.'), user('안녕')), [])
  assert.deepEqual(active(story, user('연우가 왔다.')), [person.id])
  const window = [user('연우'), reply('응'), user('첫째'), reply('응'), user('둘째')]
  assert.deepEqual(active(story, ...window), [person.id])
  assert.deepEqual(active(story, ...window, reply('응'), user('셋째')), [])
  person.keywords.push('역장')
  assert.deepEqual(newActivation().keywords, [])
})

test('implicit names follow renames; manually edited keywords and an empty list never regain the name', () => {
  const renamed = { ...profile, includeName: true, name: '연희', keywords: ['연우'] }
  assert.deepEqual(activationKeywords(profile), ['연우'])
  assert.deepEqual(activationKeywords(renamed), ['연희', '연우'])
  assert.deepEqual(activationKeywords({ ...renamed, includeName: false }), ['연우'])
  assert.deepEqual(
    activationKeywords({ ...profile, keywords: [' 연우 ', '연우'.normalize('NFD'), 'ＤＪ', 'dj', '  '] }),
    ['연우', 'ＤＪ'],
  )
  assert.deepEqual(active(bot, user('연우가 인사한다')), ['one'])
  for (const preferLongerNames of [false, true]) {
    const c = { ...profile, includeName: false, keywords: ['역장'] }
    const work = { ...bot, preferLongerNames, characters: [c] }
    assert.deepEqual(active(work, user('연우가 인사한다')), [])
    assert.deepEqual(active(work, user('역장에게 인사한다')), ['one'])
    assert.deepEqual(active({ ...work, characters: [{ ...c, keywords: [] }] }, user('역장 연우')), [])
    assert.deepEqual(active({ ...work, characters: [{ ...c, always: true }] }, user('기차')), ['one'])
    assert.deepEqual(active(forRoom(work, { disabledCharacterIds: [c.id] }), user('역장')), [])
  }
})

test('two namesakes can use distinct trigger windows and scene keys without treating places as aliases', () => {
  const c = { ...profile, keywords: ['대합실'], scanTurns: 1, includeName: false }
  const d = { ...c, id: 'two', keywords: ['매표소'], scanTurns: 2 }
  const story = { ...bot, characters: [c, d], preferLongerNames: true }
  assert.deepEqual(active(story, user('연우를 찾는다')), [])
  assert.deepEqual(active(story, user('대합실의 연우')), [c.id])
  assert.deepEqual(active(story, user('이동'), reply('대합실과 매표소를 살핀다'), user('다음')), [d.id])
  const turns = [user('대합실에서 연우를 만났다')]
  const spec = extractionPrompt(story, memory, turns, options.userName, undefined, {
    summaryLength: 300, summaryGuide: '', distinguishNamesakes: true,
  })
  const data = JSON.parse(spec.messages[0].content)
  const label = characterLabels(story.characters, options.userName).get(c.id)!
  assert.deepEqual(data.namesakes, [])
  assert.ok(data.participants.includes(label))
  const saved = mergeExtraction(
    memory,
    JSON.stringify({ relations: [{ from: label, to: '나', label: '도움' }] }),
    participantDirectory(story, options.userName),
    { firstTurn: 0, throughTurn: 0, previousIds: [], distinguishNamesakes: true },
  )
  assert.equal(saved.relations[0].fromId, c.id)
  assert.equal(saved.relations[0].from, c.name)
})

test('character JSON and work validation round-trip includeName without rewriting legacy characters', () => {
  const characters = [
    profile,
    { ...profile, id: 'two', includeName: false, keywords: ['별'] },
    { ...profile, id: 'three', includeName: true, keywords: [] },
  ]
  const values = (people: Character[]) => people.map((c) => c.includeName)
  const loaded = parseCharacters(exportCharacters(characters), [])
  assert.deepEqual(values(loaded), [undefined, false, true])
  assert.equal('includeName' in loaded[0], false)
  assert.deepEqual(values(botSchema.parse({ ...bot, characters }).characters), values(loaded))
  assert.deepEqual(activationKeywords(loaded[1]), ['별'])
  const invalid = [{ ...profile, includeName: 'false' }]
  assert.throws(() => parseCharacters(JSON.stringify(invalid), []), /includeName/)
  assert.equal(botSchema.safeParse({ ...bot, characters: invalid }).success, false)
})

test('vault copies use local trigger settings, and overlap warnings only count effective keywords', () => {
  const card: ActorCard = {
    ...profile,
    id: randomUUID(),
    version: 1,
    folderId: null,
    name: '이슬',
    includeName: false,
    always: false,
    keywords: ['역장'],
    scanTurns: 1,
    includeOpening: false,
    expressions: [],
    appearance: '',
    speech: '',
    examples: '',
    personality: '',
  }
  const local = { name: '연우', group: '', role: '', expressionMode: 'auto' as const }
  assert.doesNotMatch(checkActor(bot, card, local).warnings.join(' '), /호출어/)
  assert.match(checkActor(bot, { ...card, includeName: true }, local).warnings.join(' '), /호출어/)
  const staged = insertActor(bot, card, local)
  const copy = staged.characters[1]
  assert.equal(copy.includeName, false)
  assert.deepEqual(active(staged, user('연우')), [profile.id])
  assert.deepEqual(active(staged, user('역장')), [copy.id])
  const edited = insertActor(staged, { ...card, version: 2, keywords: ['승객'] }, local, copy.id)
  assert.deepEqual(active(edited, user('승객')), [copy.id])
  assert.deepEqual(active(edited, user('역장')), [])
  assert.deepEqual(card.keywords, ['역장'])
  assert.equal(copy.includeName, false)
})
