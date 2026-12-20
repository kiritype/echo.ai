import { randomUUID } from 'node:crypto'
import { characterNameKey as normalize, currentFact, factKey, type MemoryFact } from '../../shared/types.ts'

// Relative pair -> shared name -> participant labels supported by that pair.
export type RecordingOwners = Map<number, Map<string, string[]>>

// Only the recording request knows which facts and complete pairs the model actually saw.
// Model-supplied identifiers and absolute dates are never trusted.
export type FactWindow = {
  firstTurn: number
  throughTurn: number
  previousIds: string[]
  owners?: RecordingOwners
  distinguishNamesakes?: boolean
}
export type Observation = {
  content: string
  keywords: string[]
  subject?: string
  attribute?: string
  previous?: number
  turn?: number
}

type Participants = ReadonlyMap<string, { id?: string; name?: string; enabled?: boolean } | boolean>

// A recorder may wrap a participant in brackets. Only unwrap an exact, unique
// cast name. Literal names, actual disambiguation labels and free text are data.
export function recordedName(value: string, participants?: Participants) {
  if (!participants || !/^\[[^[\]]+\]$/u.test(value) || participants.has(value)) return value
  const name = value.slice(1, -1).trim()
  const person = participants.get(name)
  if (typeof person !== 'object' || !person.id || person.enabled === false || person.name !== name) return value
  const literal = normalize(value)
  for (const [label, other] of participants) {
    if (
      normalize(label) === literal ||
      (typeof other === 'object' && other.name && normalize(other.name) === literal)
    )
      return value
  }
  return name
}

// Some recorders put the value in the key ("거주지: 흰 등대 사택"). Restrict
// repairs to single-state fields. "관계: 여울" and "관계: 유진" are distinct.
const embeddedValue = /^(거주지|주소|위치|소재지|직업|직책|소유자|보관 장소)\s*[:：=＝]\s*(\S.*)$/u
function normalizeState<T extends Observation>(item: T, participants?: Participants): T {
  if (!item.subject || !item.attribute) return item
  const match = embeddedValue.exec(item.attribute.trim())
  const subject = recordedName(item.subject, participants)
  if (subject !== item.subject) item = { ...item, subject }
  if (!match) return item
  const [, attribute, value] = match
  // Don't discard a value if the recorder wrote it only in the key.
  const content = normalize(item.content).includes(normalize(value))
    ? item.content
    : item.content + ' (' + item.attribute + ')'
  return content.length <= 500 ? { ...item, attribute, content } : item
}

function stateKey(fact: Observation) {
  return factKey(normalizeState(fact))
}

function protectedFact(fact: MemoryFact) {
  return fact.pinned || fact.manual || fact.validFrom === undefined
}

// Read-only view of older snapshots. A later dated state ends its predecessor
// even if that later state has itself ended. Keep the original order and IDs
// for chunk references, proposals, and previousFacts indices.
export function effectiveFacts(facts: MemoryFact[], participants?: Participants): MemoryFact[] {
  const result = facts.map((fact) =>
    fact.pending || protectedFact(fact) ? fact : normalizeState(fact, participants),
  )
  if (result.every((fact, i) => fact === facts[i])) return result
  const groups = new Map<string, number[]>()
  for (const [index, fact] of result.entries()) {
    if (fact.pending || protectedFact(fact)) continue
    const key = factKey(fact)
    if (!key) continue
    const group = groups.get(key)
    if (group) group.push(index)
    else groups.set(key, [index])
  }
  for (const group of groups.values()) {
    if (!group.some((i) => result[i] !== facts[i])) continue
    group.sort((a, b) => result[b].validFrom! - result[a].validFrom!)
    let end: number | undefined
    let turn: number | undefined
    for (const index of group) {
      const fact = result[index]
      if (turn !== fact.validFrom) {
        end = turn
        turn = fact.validFrom
      }
      if (end !== undefined && currentFact(fact)) result[index] = { ...fact, validUntil: end }
    }
  }
  return result
}

function effectiveTurn(f: Observation, window: FactWindow) {
  const { firstTurn, throughTurn } = window
  if (f.turn && Number.isInteger(f.turn) && f.turn > 0 && f.turn <= throughTurn - firstTurn + 1)
    return firstTurn + f.turn - 1
  return throughTurn
}

export function applyObservations(
  original: MemoryFact[],
  additions: Observation[],
  window: FactWindow,
  participants?: Participants,
) {
  const facts = effectiveFacts(original, participants)
  const updated = new Set<string>()
  const ordered = additions
    .map((item) => ({ item: normalizeState(item, participants), turn: effectiveTurn(item, window) }))
    .sort((a, b) => a.turn - b.turn)
  for (const { item, turn } of ordered) {
    const key = factKey(item)
    const text = normalize(item.content)
    if (
      facts.some(
        (f) =>
          f.validUntil === undefined &&
          normalize(f.content) === text &&
          (!key || !factKey(f) || stateKey(f) === key),
      )
    )
      continue
    const referenced =
      item.previous && Number.isInteger(item.previous) ? window.previousIds[item.previous - 1] : undefined
    const prior = referenced && facts.find((f) => f.id === referenced && currentFact(f))
    const matches = key ? facts.filter((f) => currentFact(f) && stateKey(f) === key) : []
    const review = matches.find((f) => protectedFact(f) || f.validFrom! > turn)
    const match = review ?? matches[0]
    const next: MemoryFact = {
      id: randomUUID(),
      content: item.content,
      keywords: item.keywords,
      pinned: false,
      validFrom: turn,
      ...(key && { subject: item.subject, attribute: item.attribute }),
    }
    // An explicit suggestion about an unclassified fact needs review. An index alone
    // cannot retire a fact, nor can it override a different subject/attribute pair.
    const previous = match || (prior && (!key || !factKey(prior)) ? prior : undefined)
    if (previous) {
      if (!key || !match || review) {
        next.pending = true
        next.replaces = previous.id
      } else {
        updated.add(key)
        for (const active of matches) facts[facts.indexOf(active)] = { ...active, validUntil: turn }
      }
    }
    facts.push(next)
  }
  // Only persist end dates for states actually updated in this batch. Reading
  // or recording an unrelated scene must not rewrite old data.
  for (const [i, old] of original.entries()) {
    const next = facts[i]
    if (next === old) continue
    const key = factKey(next)
    facts[i] =
      key && updated.has(key) && next.validUntil !== old.validUntil
        ? { ...old, validUntil: next.validUntil }
        : old
  }
  return facts
}

// Unrelated edits (e.g. a character relationship) must not convert all automated facts
// into manual ones. Protect a fact only when the user adds or revises it.
export function manualFacts(original: MemoryFact[], submitted: MemoryFact[], turn: number) {
  const previous = new Map(original.map((f) => [f.id, f]))
  const currentKeys = new Set<string>()
  return submitted.map((item) => {
    const old = previous.get(item.id)
    // Old clients omit all state fields. Keep stored metadata, and leave
    // genuinely undated legacy records undated (they are protected above).
    const legacy =
      !item.manual &&
      !item.pending &&
      item.subject === undefined &&
      item.attribute === undefined &&
      item.validFrom === undefined &&
      item.validUntil === undefined &&
      !item.replaces
    const f = legacy && old ? { ...old, ...item } : item
    const key = factKey(f)
    if (!!f.subject !== !!f.attribute)
      throw new Error('기억의 대상과 속성을 함께 입력하거나 둘 다 비워 주세요.')
    if ((f.validFrom ?? 0) > (f.validUntil ?? turn) || (f.validUntil ?? 0) > turn)
      throw new Error('기억의 유효 기간이 현재 대화 범위와 맞지 않습니다.')
    if (f.pending && (f.validUntil !== undefined || f.pinned))
      throw new Error('변경 제안을 먼저 적용하거나 제외해 주세요.')
    if (key && currentFact(f)) {
      if (currentKeys.has(key))
        throw new Error(
          '같은 대상과 속성의 현재 기억이 여러 개입니다. 이전 기억을 종료하거나 대상을 구분해 주세요.',
        )
      currentKeys.add(key)
    }
    if (!currentFact(f) || (legacy && !old)) return f
    const changed =
      !old ||
      old.pending ||
      old.validUntil !== undefined ||
      old.content !== f.content ||
      factKey(old) !== key ||
      JSON.stringify(old.keywords) !== JSON.stringify(f.keywords)
    return changed
      ? { ...f, manual: true, validFrom: f.validFrom ?? turn }
      : old.manual
        ? { ...f, manual: true }
        : f
  })
}
