import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import { MemoryOutputError } from './outputError.ts'
import type { Bot, Memory, Prefs, Turn, TurnChunk } from '../../shared/types.ts'
import { characterNameKey as normalize, currentFact, defaultPrompts } from '../../shared/types.ts'
import { defaultSummaryLength, memoryDefaults } from '../../shared/defaults.ts'
import { plainFacts, plainNames } from './recallPeople.ts'
import {
  applyObservations,
  effectiveFacts,
  recordedName,
  type FactWindow,
  type Observation,
} from './facts.ts'
import { narrative, tokens } from '../chat/transcript.ts'
import { confirmedAppearance, evidence, mentions, potentialName } from './mentions.ts'
import { maskNames, type NameRange } from '../../shared/chat/names.ts'
import { characterLabels, relationPair } from '../../shared/characters/characterNames.ts'
import { namesakeRecording } from '../../labs/namesakes/recording.ts'
import {
  matches,
  template,
  linkedAliases,
  visibleRelations,
  participantDirectory,
  type Participant,
} from './prompt.ts'

type RecordingPrefs = Pick<Prefs, 'autoRegisterCharacters' | 'useWorkTitle'>
export type RecordingChunk = TurnChunk & { discoveries?: { name: string; role: string }[] }

type SummaryOptions = RecordingPrefs & {
  openingNames?: NameRange[]
  resolvedInputs?: ReadonlyMap<number, string>
  summaryLength: number
  summaryGuide: string
  outputLimit?: number
  memoryPrompt?: string
  relationPrompt?: string
  onPreviousFact?: (id: string) => void
  owners?: FactWindow['owners']
  relationEvidence?: Map<number, string>
  distinguishNamesakes?: boolean
}
const outputShape = z.strictObject({
  chunks: z.array(
    z.strictObject({
      turn: z.int(),
      summary: z.string(),
      keywords: z.array(z.string()),
      characters: z.array(z.string()),
      facts: z.array(
        z.strictObject({
          content: z.string(),
          keywords: z.array(z.string()),
          subject: z.string(),
          attribute: z.string(),
          previous: z.int(),
        }),
      ),
      relations: z.array(
        z.strictObject({
          from: z.string(),
          to: z.string(),
          label: z.string(),
          detail: z.string(),
        }),
      ),
    }),
  ),
})
const { $schema, ...schema } = z.toJSONSchema(outputShape)
export const extractionSchema = schema

/** Consume an oldest-first prefix so a subsequent pass can continue from a precise cursor. */
export function extractionPrompt(
  bot: Bot,
  memory: Memory,
  messages: Turn[],
  userName: string,
  contextSize = memoryDefaults.input,
  {
    summaryLength,
    openingNames,
    resolvedInputs,
    summaryGuide,
    outputLimit = Infinity,
    memoryPrompt = defaultPrompts.memoryPrompt,
    relationPrompt = defaultPrompts.relationPrompt,
    onPreviousFact,
    owners = new Map(),
    relationEvidence,
    distinguishNamesakes = false,
    useWorkTitle,
    autoRegisterCharacters,
  }: SummaryOptions = { summaryLength: defaultSummaryLength, summaryGuide: '' },
): { system: string; messages: Turn[]; consumed: number } {
  const render = template(bot, userName, summaryLength)
  const resolve = template(bot, userName)
  const labels = characterLabels(bot.characters, userName)
  const people = participantDirectory(bot, userName, labels, true, { useWorkTitle })
  const automatic = new Set(bot.characters.filter((c) => c.firstSeenTurn).map((c) => c.id))
  const namesakes = distinguishNamesakes ? namesakeRecording(bot.characters, labels, owners) : undefined
  const system = [
    render(memoryPrompt.trim()),
    render(relationPrompt.trim()),
    namesakes?.instruction,
    summaryGuide.trim() && '[추가 요약 기준]\n' + render(summaryGuide.trim()),
    '한국어 JSON 객체 하나만 출력하세요. turns의 user와 assistant 한 쌍마다 chunks 한 건씩, turn은 1부터 pairCount까지. 단독 첫 인사는 제외하고 쌍이 없으면 {"chunks":[]}로 답하세요.',
    'summary는 해당 턴 요약, keywords는 이름·장소·사건, 사실·관계 변화가 없으면 빈 배열입니다.',
    autoRegisterCharacters === false
      ? 'characters에는 등장인물 이름을 쓰세요.'
      : 'characters는 답변 속 등장인물의 고유 이름(관계 없는 새 인물·숫자 활동명 포함, 임시 배역 제외)입니다.',
    'facts의 단일 상태는 subject에 대상 이름만, attribute에 값이 바뀌어도 그대로 유지되는 속성명만 적으세요. 주소·장소·직업의 실제 값은 content에만 적으세요. 이사 전후의 attribute는 모두 "거주지"입니다. 단일 상태가 아니면 둘 다 빈칸으로 두세요.',
    '같은 대상·속성은 이전 속성명과 previousFacts 순번(previous, 1부터, 없으면 0)을 쓰세요.',
    '{"chunks":[{"turn":1,"summary":"","keywords":[],"characters":[],"facts":[{"content":"","keywords":[],"subject":"","attribute":"","previous":0}],"relations":[{"from":"","to":"","label":"","detail":""}]}]}',
  ]
    .filter(Boolean)
    .join('\n')
  const data = {
    userName,
    participants: [...people].flatMap(([label, person]) =>
      person.enabled === false ||
      (!distinguishNamesakes && person.name !== label) ||
      (person.id && automatic.has(person.id))
        ? []
        : [label],
    ),
    ...(namesakes && { namesakes: namesakes.hints }),
    previousSummary: resolve(distinguishNamesakes ? memory.summary : plainNames(memory.summary, people)),
    previousFacts: [] as Pick<Memory['facts'][number], 'content' | 'keywords' | 'subject' | 'attribute'>[],
    previousRelations: [] as Pick<Memory['relations'][number], 'from' | 'to' | 'label' | 'detail'>[],
    pairCount: 0,
    turns: [] as Turn[],
  }
  let used = tokens(system) + tokens(JSON.stringify(data)) + 12
  // Approximate a synopsis at half the length ceiling plus 100 tokens
  // for JSON, keywords and updates. Always allow at least one pair.
  const estimatedPerPair = 100 + Math.ceil(summaryLength / 2)
  const maxPairs = Math.max(1, Math.floor(outputLimit / estimatedPerPair))
  function append<T>(items: T[], item: T) {
    const cost = tokens(JSON.stringify(item) + ',')
    if (used + cost > contextSize) return false
    used += cost
    items.push(item)
    return true
  }
  // A model must see the answer alongside its question. A greeting, or the
  // tail of a partial update saved by an older version, can stand on its own.
  for (let index = 0; index < messages.length;) {
    const pair = messages[index].role === 'user' && messages[index + 1]?.role === 'assistant'
    if (pair && data.pairCount >= maxPairs) break
    const batch = messages.slice(index, index + (pair ? 2 : 1)).map(({ role, content }) => {
      const sent = role === 'user' ? resolvedInputs?.get(index) : undefined
      if (sent !== undefined) return { role, content: narrative(sent) }
      const frozen = index === 0 && !pair && role === 'assistant' ? openingNames : undefined
      const { source, restore } = maskNames(content, { title: bot.title, userName }, frozen)
      return { role, content: restore(narrative(source)) }
    })
    const countCost = pair ? String(data.pairCount + 1).length - String(data.pairCount).length : 0
    const cost = batch.reduce((sum, item) => sum + tokens(JSON.stringify(item) + ','), countCost)
    if (used + cost > contextSize) {
      if (pair && !data.turns.length)
        throw new Error(
          '기억 모델의 컨텍스트에 대화 한 쌍이 들어가지 않습니다. 기억 입력 한도를 늘리거나 이전 요약을 줄여 주세요.',
        )
      break
    }
    used += cost
    if (pair) {
      data.pairCount++
      // Keep only complete pairs that fit this request, after substitutions
      // and widget removal. Never trust names in a model-generated summary.
      relationEvidence?.set(data.pairCount, batch.map((turn) => evidence(turn.content)).join('\n'))
    }
    data.turns.push(...batch)
    index += batch.length
  }
  if (!Number.isFinite(contextSize) || used > contextSize || (messages.length && !data.turns.length)) {
    throw new Error('기억 모델의 컨텍스트가 부족합니다. 이전 요약을 줄이거나 입력 한도를 늘려 주세요.')
  }
  const text = normalize(data.turns.map((t) => t.content).join('\n'))
  // Long-running simulation rooms can accumulate hundreds of minor characters.
  // Keep the current exchange's input space ahead of their optional labels.
  if (automatic.size) {
    for (const [label, person] of people) {
      if (!person.id || !automatic.has(person.id) || person.enabled === false) continue
      if (!distinguishNamesakes && person.name !== label) continue
      if (mentions(text, person.name)) append(data.participants, label)
    }
  }
  namesakes?.collect(data, linkedAliases(bot), matches, append)
  const relations = visibleRelations(bot, memory, userName, labels, distinguishNamesakes, people, { useWorkTitle })
  for (const { from, to, label, detail } of relations) {
    if (namesakes?.unconfirmed(from) || namesakes?.unconfirmed(to)) continue
    if (
      from === userName ||
      to === userName ||
      matches(text, normalize(people.get(from)?.name ?? from)) ||
      matches(text, normalize(people.get(to)?.name ?? to))
    ) {
      append(data.previousRelations, { from, to, label: resolve(label), detail: resolve(detail) })
    }
  }
  const facts = effectiveFacts(memory.facts, people)
  for (const fact of distinguishNamesakes ? facts : plainFacts(facts, people)) {
    if (!currentFact(fact)) continue
    if (fact.subject && !fact.pinned && namesakes?.unconfirmed(fact.subject)) continue
    const keywords = fact.keywords.map((key) => resolve(key))
    if (
      fact.pinned ||
      (fact.subject && matches(text, normalize(fact.subject))) ||
      keywords.some((key) => matches(text, normalize(key)))
    ) {
      const included = append(data.previousFacts, {
        content: resolve(fact.content),
        keywords,
        ...(fact.subject && { subject: fact.subject, attribute: fact.attribute }),
      })
      if (included) onPreviousFact?.(fact.id)
    }
  }
  return {
    system,
    messages: [{ role: 'user', content: JSON.stringify(data) }],
    consumed: data.turns.length,
  }
}

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function field(value: unknown, limit: number) {
  return typeof value === 'string' && value.length <= limit ? value.trim() : ''
}

/** A model can suggest additions and directed updates, never IDs, pins or deletions. */
export function mergeExtraction(
  memory: Memory,
  raw: string,
  allowed?: Map<string, Participant>,
  window: FactWindow & {
    relationEvidence?: ReadonlyMap<number, string>
    formerPersonas?: ReadonlySet<string>
    bot?: Bot
    prefs?: RecordingPrefs
  } = {
    firstTurn: 0,
    throughTurn: 0,
    previousIds: [],
  },
  onChunk?: (chunk: RecordingChunk) => void,
): Memory {
  const invalid = new MemoryOutputError('shape')
  if (!raw.trim()) throw new MemoryOutputError('empty')
  let result: unknown
  try {
    const text = raw.trim().replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/i, '$1')
    result = JSON.parse(text)
  } catch {
    throw new MemoryOutputError('json')
  }
  if (!record(result)) throw invalid
  const count = window.firstTurn > 0 ? window.throughTurn - window.firstTurn + 1 : 0
  const legacy = !('chunks' in result)
  const entries = new Map<number, Record<string, unknown>>()
  if (legacy) {
    // Older custom providers can still send one aggregate. Never clone it
    // across turns or attach a batch summary to an arbitrary answer.
    if (!['summary', 'facts', 'relations'].some((key) => key in result)) throw invalid
    entries.set(count, result)
  } else {
    if (!Array.isArray(result.chunks)) throw invalid
    if (count && !result.chunks.length) throw new MemoryOutputError('summary')
    for (const entry of result.chunks) {
      if (!record(entry)) throw invalid
      const { turn } = entry
      if (
        typeof turn !== 'number' ||
        !Number.isInteger(turn) ||
        turn < 1 ||
        turn > count ||
        entries.has(turn)
      )
        throw new MemoryOutputError('turn')
      if (!field(entry.summary, 2000)) throw new MemoryOutputError('summary')
      entries.set(turn, entry)
    }
  }

  function list(value: unknown, max: number): unknown[] {
    if (value === undefined) return []
    if (!Array.isArray(value)) throw invalid
    return value.slice(0, max)
  }
  function strings(value: unknown, max: number, length: number) {
    const items = list(value, max)
    if (!legacy && items.some((item) => typeof item !== 'string')) throw invalid
    return [...new Set(items.map((word) => field(word, length)).filter(Boolean))]
  }
  const names = new Map<string, Participant & { label: string }>()
  const namesakes = new Set<string>()
  const aliases = new Map<string, string | null>()
  for (const person of window.bot?.characters ?? []) {
    for (const alias of person.speakerAliases ?? []) {
      const key = normalize(alias)
      aliases.set(key, aliases.has(key) && aliases.get(key) !== person.id ? null : person.id)
    }
  }
  if (allowed) {
    for (const [label, person] of allowed) {
      names.set(normalize(label), { ...person, label })
      if (person.name !== label) namesakes.add(normalize(person.name))
    }
  }
  const participant = (v: unknown) => {
    const name = recordedName(field(v, 100), allowed)
    if (!allowed) return { name, label: name, id: undefined }
    const key = normalize(name)
    const alias = aliases.get(key)
    let person = names.get(key)
    if (aliases.has(key) && (!alias || (person && person.id !== alias))) return
    if (alias && !person) person = [...names.values()].find((p) => p.id === alias)
    if (person?.enabled === false) return
    if (!window.distinguishNamesakes && person && namesakes.has(normalize(person.name))) return
    return person
  }
  const observations: Observation[] = []
  const relations = [...memory.relations]
  // Unbound endpoints already have a room-local identity in relationPair.
  // Preserve the spelling of manual entries and earlier observations.
  const localNames = new Map<string, string>()
  for (const r of relations) {
    if (!r.fromId) localNames.set(normalize(r.from), r.from)
    if (!r.toId) localNames.set(normalize(r.to), r.to)
  }
  const evidenceByTurn = window.relationEvidence
  const discover = !!window.bot && window.prefs?.autoRegisterCharacters !== false
  const aggregate = legacy && evidenceByTurn ? [...evidenceByTurn.values()].join('\n') : ''
  const chunks = new Map<number, RecordingChunk>()
  // Only positions relative to this request are trusted. Relation changes
  // for the same direction must be applied in the order of the exchanges.
  for (const [relative, entry] of [...entries].sort(([a], [b]) => a - b)) {
    if ('summary' in entry && (typeof entry.summary !== 'string' || entry.summary.length > 2000))
      throw new MemoryOutputError('summary')
    const factOwners = new Set<string>()
    const bindings = window.distinguishNamesakes ? window.owners?.get(relative) : undefined
    // A valid label can still be the wrong person. The message pair is
    // authoritative, never the model's guess or an earlier pair's cast.
    function resolve(value: unknown) {
      const person = participant(value)
      if (!bindings || (person && !person.id)) return person
      const labels = bindings.get(normalize(person?.name ?? field(value, 100)))
      if (!labels) return person
      if (labels.length === 1) return participant(labels[0])
      return person && labels.includes(person.label) ? person : undefined
    }
    function correctLabels(text: string, limit: number) {
      if (bindings) {
        for (const { name, label } of names.values()) {
          if (name === label) continue
          const actual = bindings.get(normalize(name))
          if (actual && !actual.includes(label))
            text = text.replaceAll(label, actual.length === 1 ? actual[0] : name)
        }
      }
      return field(text, limit)
    }
    for (const item of list(entry.facts, 8)) {
      if (
        !record(item) ||
        typeof item.content !== 'string' ||
        ('keywords' in item && !Array.isArray(item.keywords)) ||
        (!legacy &&
          (('subject' in item && typeof item.subject !== 'string') ||
            ('attribute' in item && typeof item.attribute !== 'string') ||
            ('previous' in item && !Number.isInteger(item.previous))))
      )
        throw invalid
      const content = correctLabels(field(item.content, 500), 500)
      if (!content) continue
      // Never guess a namesake from the order of participants or previousFacts.
      // Non-person subjects (e.g. a key or ship) remain valid.
      const subject = field(item.subject, 100)
      const owner = resolve(subject)
      const key = normalize(subject)
      const name = key
        .replace(/^\[([^[\]]+)\]$/u, '$1')
        .trim()
        .replace(/\s*\[[^\]]+\]$/u, '')
      if (!owner?.id && (namesakes.has(name) || namesakes.has(key))) continue
      if (!owner && (names.get(key)?.id || names.get(name)?.enabled === false)) continue
      if (owner?.id && owner.label !== owner.name && owner.label.length > 80) continue
      if (owner?.id && owner.label !== owner.name) factOwners.add(owner.label)
      observations.push({
        content,
        keywords: strings(item.keywords, 8, 80),
        subject: field(owner?.label ?? subject, 80),
        attribute: field(item.attribute, 80),
        previous: typeof item.previous === 'number' ? item.previous : undefined,
        turn: legacy && typeof item.turn === 'number' ? item.turn : relative,
      })
    }
    const changes = new Map<string, TurnChunk['relations'][number]>()
    const unregistered = new Set<string>()
    const discoveries = new Map<string, { name: string; role: string }>()
    const prose = legacy ? aggregate : evidenceByTurn?.get(relative)
    // evidence() folds line breaks within each side. Only the assistant half
    // of this exact pair can introduce an AI-created guest.
    const answer = (!legacy || count === 1) && evidenceByTurn?.get(relative)?.split('\n')[1]
    function relationPerson(value: string, appearanceOnly = false) {
      const person = resolve(value)
      if (person || !prose) return person
      const name = field(value, 100)
      const key = normalize(name)
      // A disabled or ambiguous cast member must never re-enter as a
      // name-only speaker. Reserve both literal names and disambiguated labels.
      if (
        names.has(key) ||
        namesakes.has(key) ||
        aliases.has(key) ||
        window.formerPersonas?.has(key) ||
        (window.bot && key === normalize(window.bot.title)) ||
        !potentialName(name) ||
        !mentions(prose, name)
      )
        return
      const label = localNames.get(key) ?? name
      const verified = answer && confirmedAppearance(answer, label)
      if (/^\p{N}/u.test(key) && !verified) return
      if (discover && verified) {
        discoveries.set(key, verified)
        unregistered.add(label)
        localNames.set(key, label)
      } else if (appearanceOnly) return
      return { name: label, label, id: undefined }
    }
    for (const item of list(entry.relations, 12)) {
      if (
        !record(item) ||
        typeof item.from !== 'string' ||
        typeof item.to !== 'string' ||
        typeof item.label !== 'string' ||
        (!legacy && 'detail' in item && typeof item.detail !== 'string')
      )
        throw invalid
      const source = relationPerson(item.from)
      const target = relationPerson(item.to)
      const label = field(item.label, 100)
      const detail = correctLabels(field(item.detail, 500), 500)
      if (!source?.name || !target?.name || !label || normalize(source.label) === normalize(target.label))
        continue
      for (const person of [source, target]) {
        if (allowed && !names.has(normalize(person.label))) {
          localNames.set(normalize(person.label), person.label)
          unregistered.add(person.label)
        }
      }
      const pair = {
        from: source.name,
        to: target.name,
        ...(source.id && { fromId: source.id }),
        ...(target.id && { toId: target.id }),
      }
      const key = relationPair(pair)
      const index = relations.findIndex((r) => relationPair(r) === key)
      if (index >= 0 && label === relations[index].label && (!detail || detail === relations[index].detail))
        continue
      changes.set(key, { from: source.label, to: target.label, label, detail })
      if (index < 0) relations.push({ id: randomUUID(), ...pair, label, detail })
      else
        relations[index] = {
          ...relations[index],
          label,
          detail: detail || relations[index].detail,
        }
    }
    const summary = correctLabels(field(entry.summary, 2000), 2000)
    if (summary && (!legacy || count === 1)) {
      const turn = window.firstTurn + relative - 1
      const characters = new Set<string>()
      for (const value of strings(entry.characters, 32, 100)) {
        const person = discover ? relationPerson(value, true) : resolve(value)
        if (person?.label) characters.add(person.label)
      }
      for (const owner of factOwners) characters.add(owner)
      for (const name of unregistered) characters.add(name)
      if (bindings) for (const labels of bindings.values()) for (const label of labels) characters.add(label)
      // Bind only labels validated against this room. Model-supplied identifiers are untrusted.
      const labels = new Set([...characters, ...[...changes.values()].flatMap((r) => [r.from, r.to])])
      const participants = [...labels].flatMap((label) => {
        const id = allowed?.get(label)?.id
        return id ? [{ label, id }] : []
      })
      chunks.set(turn, {
        turn,
        source: 'model',
        summary,
        characters: [...characters],
        ...(participants.length && { participants }),
        ...(unregistered.size && { unregistered: [...unregistered] }),
        ...(discoveries.size && { discoveries: [...discoveries.values()] }),
        keywords: strings(entry.keywords, 8, 80),
        factIds: [],
        relations: [...changes.values()],
      })
    }
  }

  const facts = applyObservations(memory.facts, observations, window, allowed)
  for (const fact of facts.slice(memory.facts.length)) {
    if (fact.validFrom !== undefined) chunks.get(fact.validFrom)?.factIds.push(fact.id)
  }
  // Do not emit a partial result if a later item is malformed.
  for (const chunk of chunks.values()) onChunk?.(chunk)
  return { summary: (legacy && field(result.summary, 2000)) || memory.summary, facts, relations }
}
