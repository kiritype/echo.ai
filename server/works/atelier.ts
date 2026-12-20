import { randomUUID } from 'node:crypto'
import { posix } from 'node:path'
import type { Bot } from '../../shared/types.ts'
import { renderSelf } from '../../shared/characters/actors.ts'
import { enabledLore, loreSource } from '../../shared/works/lore.ts'
import { botSchema } from '../storage/schema.ts'

const tableName = '_keywords.md'
const headers = [
  ['경로', 'ID', '이름', '키워드', '우선순위', '항상 넣기'],
  ['Path', 'ID', 'Name', 'Keywords', 'Priority', 'Always'],
]
const reserved = /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i
const unsafe = /[\\/:*?"<>|\p{Cc}]/gu
const key = (s: string) => s.normalize('NFC').toLowerCase()
const stem = (path: string) => posix.parse(path).name
const pad = (i: number) => String(i).padStart(3, '0')

function pathKey(path: string) {
  const invalid = path
    .split('/')
    .some(
      (part) =>
        !part ||
        part !== part.trim() ||
        part.startsWith('.') ||
        part.endsWith('.') ||
        part.search(unsafe) >= 0 ||
        reserved.test(part) ||
        Buffer.byteLength(part) > 255,
    )
  if (invalid || !/\.(?:md|jsx)$/i.test(path)) throw new Error('지원하지 않는 원고 경로입니다.')
  return key(path)
}

function safeStem(value: string) {
  const name =
    value
      .normalize('NFC')
      .replace(unsafe, '_')
      .replace(/^[. ]+|[. ]+$/g, '') || '항목'
  let result = reserved.test(name) ? '_' : ''
  for (const char of name) {
    if (Buffer.byteLength(result + char) > 220) break
    result += char
  }
  return result
}

function row(cells: string[]) {
  return '| ' + cells.map((s) => s.replace(/[\r\n]+/g, ' ').replaceAll('|', '\\|')).join(' | ') + ' |'
}

// The manuscript's six-column table has no cast links. Emit the first active
// linked profile in place of the original, then keep additional entries as
// separate lore. The Echo ZIP retains the full editable linkage.
function manuscriptEntries(bot: Bot) {
  const lore = enabledLore(bot.lore, bot.characters)
  const profiles = new Map<string, Bot['lore'][number] | undefined>()
  for (const entry of lore) {
    // A conditional source must remain lore. Character descriptions would
    // bypass conditional evaluation after importing the manuscript.
    if (entry.characterId && !profiles.get(entry.characterId))
      profiles.set(entry.characterId, entry.enabled && !entry.conditional ? entry : undefined)
  }
  const people = bot.characters.flatMap((person) => {
    if (person.enabled === false) return []
    if (!profiles.has(person.id)) return [person]
    const linked = profiles.get(person.id)
    if (!linked) return []
    return [{
      ...person,
      description: linked.content,
      role: undefined,
      keywords: linked.keywords,
      always: linked.always,
    }]
  })
  return [
    ...people,
    ...lore.filter((entry) => entry.enabled && (!entry.characterId || profiles.get(entry.characterId) !== entry)),
  ]
}

export function exportManuscript(bot: Bot): Map<string, string> {
  const files = new Map<string, string>([['메인.md', bot.prompt]])
  const paths = new Map<string, number>()
  function add(folder: string, name: string, body: string, extension = '.md') {
    const base = folder + '/' + safeStem(name)
    let path = base + extension
    const first = key(path)
    let n = paths.get(first) ?? 2
    while (paths.has(key(path))) path = base + ' (' + n++ + ')' + extension
    paths.set(pathKey(path), 2)
    paths.set(first, n)
    files.set(path, body)
    return path
  }
  if (bot.greeting || bot.openings?.length) files.set('시작 상황.md', bot.greeting)
  bot.openings?.forEach((scene, i) => add('시작 상황', pad(i + 1) + ' ' + scene.title, scene.content))

  const rows = [row(headers[0]), '|---|---|---|---|---|---|']
  const items = manuscriptEntries(bot)
  const reservedIds = new Set(items.map((item) => item.id))
  const ids = new Set<string>()
  const next = { C: 1, L: 1 }
  for (const item of items) {
    const character = 'name' in item
    const name = character ? item.name : item.title
    const path = character
      ? add(
          '인물',
          name,
          item.portable
            ? renderSelf([item.role, item.description].filter(Boolean).join('\n'), name)
            : item.description,
        )
      : add('세계관', name, loreSource(item))
    // AtelierX accepts codes of at most 32 characters. Echo editor IDs may be UUIDs.
    let id = item.id
    if (!/^[\w-]{1,32}$/.test(id) || ids.has(id)) {
      const prefix = character ? 'C' : 'L'
      do id = prefix + pad(next[prefix]++)
      while (reservedIds.has(id))
    }
    ids.add(id)
    const words = (item.keywords ?? []).map((word) =>
      /[",]/.test(word) ? '"' + word.replaceAll('"', '""') + '"' : word,
    )
    rows.push(row([path, id, name, words.join(', '), '', (item.always ?? character) ? '예' : '아니요']))
  }
  for (const component of bot.components) add('UI', component.name, component.code, '.jsx')
  files.set(tableName, rows.join('\n') + '\n')
  return files
}

function keywords(cell: string) {
  const result: string[] = []
  let word = ''
  let quoted = false
  for (let i = 0; i < cell.length; i++) {
    const char = cell[i]
    if (char === '"' && (quoted || !word.trim())) {
      if (quoted && cell[i + 1] === '"') {
        word += char
        i++
      } else quoted = !quoted
    } else if (char === ',' && !quoted) {
      if (word.trim()) result.push(word.trim())
      word = ''
    } else word += char
  }
  if (quoted) throw new Error('_keywords.md의 따옴표를 확인하세요.')
  if (word.trim()) result.push(word.trim())
  return result
}

function readTable(source: string) {
  const rows = source
    .split(/\r\n?|\n/)
    .filter((s) => s.trim())
    .map((line) => {
      const cells = line
        .trim()
        .replace(/^\||\|$/g, '')
        .split(/(?<!\\)\|/)
        .map((s) => s.trim().replaceAll('\\|', '|'))
      if (cells.length !== 6) throw new Error('_keywords.md 표에는 열이 6개 있어야 합니다.')
      return cells
    })
  if (
    rows.length < 2 ||
    !headers.some((h) => h.every((s, i) => s === rows[0][i])) ||
    !rows[1].every((s) => /^:?-{3,}:?$/.test(s))
  ) {
    throw new Error('_keywords.md 표의 열 제목과 구분선을 확인하세요.')
  }
  return rows.slice(2).map(([path, id, name, words, priority, value]) => {
    if (
      !/^[\w-]{0,100}$/.test(id) ||
      (priority && !/^-?\d+$/.test(priority)) ||
      !/^(?:예|아니요|yes|no)$/i.test(value) ||
      !/\.md$/i.test(path)
    ) {
      throw new Error('_keywords.md의 경로, ID, 우선순위, 항상 넣기 값을 확인하세요.')
    }
    return {
      path,
      id: id || randomUUID(),
      name: name || stem(path),
      keywords: keywords(words),
      always: /^(?:예|yes)$/i.test(value),
    }
  })
}

function componentName(path: string, code: string) {
  const filename = stem(path)
  if (/^[A-Z]\w*$/.test(filename)) return filename
  // Korean filenames need a JSX call name. Read a declaration as text, never import the source.
  const name = code.match(
    /^[ \t]*(?:export\s+(?:default\s+)?)?(?:function|class|const|let|var)\s+([A-Z]\w*)\b/m,
  )?.[1]
  if (!name)
    throw new Error('JSX 파일명이나 선언에서 영문 대문자로 시작하는 컴포넌트 이름을 찾을 수 없습니다.')
  return name
}

const compact = (name: string) =>
  key(name)
    .replace(/^(?:\d+|[ms]\d+)[_. )-]+/, '')
    .replace(/[\s_.-]/g, '')
const main =
  /^(?:메인|메인프롬프트|주프롬프트|프롬프트|main|mainprompt|prompt|systemprompt|m\d+)(?:\((?:압축|compressed)\))?$/
const opening =
  /^(?:시작|시작상황|시작장면|첫장면|첫대사|첫메시지|도입부|starts?|openings?|greetings?|firstmessage|s\d+)$/
const numberedOpening =
  /^(?:s|시작\s*(?:상황|장면)|첫\s*장면|opening|start|greeting)[_. -]*\d+(?:[_. )-].*)?$/i

export function importManuscript(files: Map<string, string>, title: string): Bot {
  const entries = new Map<string, { path: string; body: string }>()
  for (const [path, body] of files) {
    const k = pathKey(path)
    if (entries.has(k)) throw new Error('이름이 중복된 원고 파일이 있습니다.')
    if (body.includes('\0')) throw new Error('원고에는 UTF-8 텍스트만 넣을 수 있습니다.')
    entries.set(k, { path, body: body.replace(/^\uFEFF/, '') })
  }
  const table = entries.get(tableName)
  if (!table) throw new Error('AtelierX 내보내기 폴더의 _keywords.md가 필요합니다.')
  entries.delete(tableName)
  const characters: Bot['characters'] = []
  const lore: Bot['lore'] = []
  for (const { path, id, name, keywords, always } of readTable(table.body)) {
    const k = pathKey(path)
    const entry = entries.get(k)
    if (!entry) throw new Error('_keywords.md에 중복되거나 찾을 수 없는 파일 경로가 있습니다.')
    entries.delete(k)
    const folders = k.split('/').slice(0, -1).map(compact)
    const cast = folders.some((s) => /^(?:인물|등장인물|캐릭터|인물설정|characters?|cast|people)$/.test(s))
    const world = folders.some((s) => /^(?:세계관|로어북|lore|lorebook|world)$/.test(s))
    const fields = { id, keywords, always, enabled: true }
    if (cast || (!world && /^C\d+$/i.test(id))) {
      characters.push({ ...fields, name, description: entry.body, avatar: '' })
    } else lore.push({ ...fields, title: name, content: entry.body })
  }

  let prompt: string | undefined
  let greeting: string | undefined
  const openings: NonNullable<Bot['openings']> = []
  const components: Bot['components'] = []
  const order = new Intl.Collator('ko', { numeric: true })
  for (const { path, body } of [...entries.values()].sort((a, b) => order.compare(a.path, b.path))) {
    const name = stem(path)
    const folders = path.split('/').slice(0, -1).map(compact)
    if (/\.jsx$/i.test(path)) {
      components.push({ id: randomUUID(), name: componentName(path, body), code: body, description: '' })
    } else if (folders.some((s) => opening.test(s)) || numberedOpening.test(name)) {
      openings.push({ id: randomUUID(), title: name.replace(/^\d{3,} /, ''), content: body })
    } else if (main.test(compact(name))) {
      if (prompt !== undefined) throw new Error('메인 프롬프트 파일은 하나만 선택하세요.')
      prompt = body
    } else if (opening.test(compact(name))) {
      if (greeting !== undefined) throw new Error('추가 시작 장면은 시작 상황 폴더에 넣어 주세요.')
      greeting = body
    } else throw new Error('분류할 수 없는 Markdown 파일이 있습니다. 메인.md와 _keywords.md를 확인하세요.')
  }
  if (prompt === undefined) throw new Error('원고에 메인.md 또는 main.md가 필요합니다.')
  if (greeting === undefined) greeting = openings.shift()?.content ?? ''
  return botSchema.parse({
    id: randomUUID(),
    title,
    description: '',
    tags: [],
    cover: '',
    images: [],
    prompt,
    greeting,
    openings,
    characters,
    lore,
    components,
  })
}
