import assert from 'node:assert/strict'
import test from 'node:test'
import type { Character } from '../shared/types.ts'
import { exportCharacters, parseCharacters } from '../src/editor/characters/characterFiles.ts'
import { groupCast, editGroup, forRoom, toggleCast } from '../shared/characters/cast.ts'
import { blank } from '../src/shared/works.ts'

const saved: Character = {
  id: 'existing-id',
  name: '한여름',
  description: '도서관에서 일한다.\n밤에는 별을 관찰한다.',
  avatar: '/uploads/portrait.webp',
}
const defaults = { enabled: true, always: true, keywords: [], scanTurns: 3, includeOpening: true }

test('cast groups round-trip by name, preserve order and move members without duplicating characters', () => {
  const people = parseCharacters(
    JSON.stringify([
      { ...saved, group: ' A 팀 ' },
      { ...saved, name: '이든' },
      { ...saved, name: '연우', group: 'a  팀' },
      { ...saved, name: '보리', group: 'B 팀' },
    ]),
    [],
  )
  const [a, b, c, d] = people
  assert.deepEqual(
    groupCast(people).map((g) => g.members),
    [[a, c], [d], [b]],
  )
  const next = editGroup(people, 'a 팀', '방송부', new Set([c.id, d.id]))
  assert.deepEqual(
    next.map((p) => p.id),
    people.map((p) => p.id),
  )
  assert.deepEqual(
    next.map((p) => p.group),
    [undefined, undefined, '방송부', '방송부'],
  )
  const copy = parseCharacters(exportCharacters(next), [])
  assert.deepEqual(
    copy.map((p) => p.group),
    next.map((p) => p.group),
  )
  assert.ok(editGroup(next, '방송부', '', new Set()).every((c) => !c.group))
  assert.throws(() => parseCharacters(JSON.stringify([{ ...saved, group: 'x'.repeat(41) }]), []), /그룹/)
})

test('room choices track character IDs after edits and cannot enable a globally disabled character', () => {
  const a = { ...saved, enabled: false },
    b = { ...saved, id: 'guest', name: '다른 인물' }
  const off = toggleCast([a, b], ['removed'], [b.id], false)
  assert.deepEqual(off, [b.id])
  const bot = { ...blank(), characters: [a, { ...b, name: '새 이름', group: '새 그룹' }] }
  assert.deepEqual(
    forRoom(bot, { disabledCharacterIds: off }).characters.map((c) => c.enabled),
    [false, false],
  )
  assert.notEqual(bot.characters[1].enabled, false)
  const on = toggleCast(bot.characters, off, [a.id, b.id], true)
  assert.equal(forRoom(bot, { disabledCharacterIds: on }).characters[0].enabled, false)
})

test('imports a character array or wrapper with fresh identities and no image references', () => {
  const records = [
    { ...saved, avatar: 'https://example.org/a.webp' },
    { ...saved, name: '  연우  ', image: 'https://example.org/b.webp' },
  ]
  for (const input of [records, { characters: records }]) {
    const [first, second] = parseCharacters('\uFEFF' + JSON.stringify(input), [])
    assert.ok(first.id && second.id && first.id !== second.id)
    assert.notEqual(first.id, saved.id)
    assert.notEqual(second.id, saved.id)
    assert.deepEqual(first, { ...saved, ...defaults, id: first.id, avatar: '' })
    assert.deepEqual(second, { ...first, id: second.id, name: '연우' })
  }
})

test('lore aliases carry activation settings and return only new characters', () => {
  const fields = {
    enabled: false,
    always: false,
    keywords: ['배', '여객선'],
    scanTurns: 20,
    includeOpening: false,
  }
  const input = [{ title: '나루', content: '배를 운전한다.', ...fields }]
  const existing = [structuredClone(saved)]
  const [person] = parseCharacters(JSON.stringify(input), existing)
  assert.deepEqual(person, {
    name: '나루',
    description: input[0].content,
    ...fields,
    id: person.id,
    avatar: '',
  })
  assert.deepEqual(existing, [saved])
  assert.equal(parseCharacters(JSON.stringify({ lore: input }), existing).length, 1)
})

test('exports portable JSON with explicit defaults and preserves activation fields on reimport', () => {
  const second = {
    ...saved,
    id: 'other-id',
    name: '이안',
    description: '',
    avatar: 'https://example.org/avatar',
    enabled: false,
    always: false,
    keywords: ['섬', '파도'],
    scanTurns: 1,
    includeOpening: false,
  }
  const text = exportCharacters([saved, second])
  assert.doesNotMatch(text, /existing-id|other-id|avatar|uploads|example\.org/)
  const data = JSON.parse(text)
  assert.deepEqual(data[0], { name: saved.name, description: saved.description, ...defaults })
  assert.deepEqual(
    parseCharacters(text, []).map(({ id, avatar, ...fields }) => fields),
    data,
  )
  assert.deepEqual({ ...data[1], id: second.id, avatar: second.avatar }, second)
})

test('portable cast JSON keeps local role and image mode without exposing vault identifiers', () => {
  const portable: Character = {
    ...saved,
    portable: true,
    actorSource: { id: 'private-source', version: 9 },
    role: '{{self}}는 작가다.',
    expressionMode: 'off',
  }
  const text = exportCharacters([portable])
  assert.doesNotMatch(text, /actorSource|private-source|avatar|uploads/)
  const [copy] = parseCharacters(text, [])
  assert.equal(copy.portable, true)
  assert.equal(copy.role, portable.role)
  assert.equal(copy.expressionMode, 'off')
  assert.equal(copy.actorSource, undefined)
  assert.throws(() => exportCharacters([{ ...portable, role: '가'.repeat(3001) }]), /배역/)
})

test('same and equivalent names survive imports against a draft and JSON round-trips with independent IDs', () => {
  const names = ['한여름', ' 한여름 ', '한여름'.normalize('NFD'), 'DJ Luna', 'ｄｊ   LUNA']
  const records = names.map((name, i) => ({ ...saved, name, description: '설정 ' + i }))
  const imported = parseCharacters(JSON.stringify(records), [saved])
  assert.deepEqual(
    imported.map((c) => c.name),
    names.map((name) => name.trim()),
  )
  const copies = parseCharacters(exportCharacters(imported), [saved, ...imported])
  const all = [saved, ...imported, ...copies]
  assert.equal(new Set(all.map((c) => c.id)).size, all.length)
  assert.deepEqual(
    copies.map(({ id, ...fields }) => fields),
    imported.map(({ id, ...fields }) => fields),
  )
})

test('a malformed list or one invalid member rejects the entire operation with a Korean explanation', () => {
  assert.throws(() => parseCharacters('{', []), /JSON/)
  for (const input of [null, {}, [], { characters: saved }, { characters: [] }]) {
    assert.throws(() => parseCharacters(JSON.stringify(input), []), /목록|배열/)
  }
  const valid = { ...saved, name: '서하' }
  for (const invalid of [
    null,
    [],
    { name: '이름만 있음' },
    { ...saved, name: ' ' },
    { ...saved, name: '나'.repeat(101) },
    { ...saved, description: 'x'.repeat(100001) },
    { ...saved, description: 1 },
    { ...saved, enabled: 1 },
    { ...saved, always: 'false' },
    { ...saved, includeOpening: null },
    { ...saved, keywords: '단어' },
    { ...saved, keywords: ['시작', null] },
    { ...saved, keywords: [' '] },
    { ...saved, keywords: ['a'.repeat(101)] },
    ...[0, 1.5, 21, '3', null].map((scanTurns) => ({ ...saved, scanTurns })),
  ]) {
    assert.throws(() => parseCharacters(JSON.stringify([valid, invalid]), []), /2번째/)
  }
})
