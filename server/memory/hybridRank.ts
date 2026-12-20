import { characterNameKey as normalize, type ContextChunk } from '../../shared/types.ts'
import { balancedOrder, exchangeKey, type Exchange, type RankedRecall } from './recallRank.ts'
import { identifyPeople, type Person } from './recallPeople.ts'
import { hasEvidence, sceneConflicts } from './recallEvidence.ts'

export type { Person }
type Options = {
  candidates: Exchange[]
  recent: Exchange[]
  eligible: RankedRecall[]
  records: ReadonlyMap<number, ContextChunk>
  semantic: ReadonlyMap<number, number>
  draft: string
  names: string[]
  people?: Person[]
  distinguishNamesakes?: boolean
  sensitivity: number
}
type Hit = { chunk: Exchange; record: ContextChunk; score: number; lexical?: RankedRecall }

// Apply time constraints only to changing properties of the requested
// subject. Comparisons ("before and now") must keep both versions.
function timeFilter(draft: string, candidates: Exchange[], records: ReadonlyMap<number, ContextChunk>) {
  const past =
    /(?:^|\s)(?:첫|옛)\s|예전|이전|원래|과거|당시|옛날|처음|초기|무렵|기\s*전(?:에|엔|\s)|\b(?:originally|previously|formerly)\b/u.test(
      draft,
    )
  const current =
    /지금|현재|요즘|요새(?:는|도|\s)|이번|이제|최신|최종|최근|(?:바뀐|바꾼|옮긴|변경한)\s*(?:뒤|후)|(?:^|\s)새\s|\b(?:now|currently|latest)\b/u.test(
      draft,
    )
  if (past === current) return undefined
  const archived = new Set<string>()
  const subjects = new Map<string, Set<string>>()
  const specified = new Set<string>()
  for (const chunk of candidates) {
    const record = records.get(chunk.turn)!
    for (const state of record.states ?? []) {
      const subject = normalize(state.subject)
      if (!subject) continue
      const attribute = normalize(state.attribute)
      const refersTo =
        draft.includes(subject) || subject.split(' ').some((s) => s.length >= 2 && draft.includes(s))
      const actor = record.characters.some((name) =>
        draft.includes(normalize(name.replace(/\s*\[[^\]]+\]$/u, ''))),
      )
      if (!refersTo && !actor && !(attribute && draft.includes(attribute))) continue
      if (!state.current) archived.add(state.key)
      const keys = subjects.get(subject) ?? new Set<string>()
      keys.add(state.key)
      subjects.set(subject, keys)
      if (attribute && draft.includes(attribute)) specified.add(state.key)
    }
  }
  for (const keys of subjects.values()) {
    if (keys.size === 1) for (const key of keys) specified.add(key)
  }
  return {
    current,
    matches: (record: ContextChunk) => {
      const states = record.states?.filter((s) => specified.has(s.key) && archived.has(s.key))
      return !states?.length || states.some((s) => s.current === current)
    },
  }
}

// Older summaries have no effective dates. Only contrast near neighbours
// sharing a subject and a concrete topic, with evidence of an actual change.
function legacyAlternatives(sorted: Hit[], current: boolean) {
  const related = new Map<string, Hit[]>()
  const ignored = new Set<Hit>()
  for (const hit of sorted) {
    if (hit.score < sorted[0].score - 0.025) break
    if (hit.record.states?.length) continue
    const { keywords, characters } = hit.record
    for (const keyword of keywords) {
      const key = normalize(keyword)
      if (!key || characters.includes(keyword)) continue
      const group = related.get(key) ?? []
      group.push(hit)
      related.set(key, group)
    }
  }
  for (const group of related.values()) {
    if (group.length !== 2) continue
    const [a, b] = group
    const [old, next] = a.chunk.turn < b.chunk.turn ? [a, b] : [b, a]
    if (!old.record.characters.some((name) => next.record.characters.includes(name))) continue
    if (
      !/변경|교체|바꿨|바뀌|바뀐|바꾸|옮겼|옮겨|넘겼|대신|이제|새로|갱신|이후|전환|조정|수정/u.test(
        next.chunk.input,
      )
    )
      continue
    ignored.add(current ? old : next)
  }
  return ignored
}

// Calibrated for multilingual-e5-small. The slider adjusts the absolute
// floor, while the bands limit competition to similarly strong neighbours.
export function hybridRank({
  candidates,
  recent,
  eligible,
  records,
  semantic,
  draft: raw,
  names,
  people = [],
  distinguishNamesakes = false,
  sensitivity,
}: Options) {
  const draft = normalize(raw)
  const floor = 0.82 + (50 - sensitivity) * 0.0008
  const actors = new Set(names.map(normalize).filter(Boolean))
  const identity = identifyPeople(draft, people, names, distinguishNamesakes)
  const time = timeFilter(draft, candidates, records)
  const evidence = hasEvidence(draft)
  const words = new Map(eligible.map((match) => [match.chunk.turn, match]))
  const hits: Hit[] = []
  const recentHits: Hit[] = []
  let rejected = 0
  for (const chunk of candidates) {
    const record = records.get(chunk.turn)!
    const lexical = words.get(chunk.turn)
    const direct = lexical?.direct.some((word) => !actors.has(word))
    // Recent shortfalls are not embedded. They still need direct evidence
    // and must pass the same identity, time and requested-value checks.
    const score = chunk.recentFallback ? lexical?.score : semantic.get(chunk.turn)
    if (
      score === undefined ||
      !Number.isFinite(score) ||
      (!chunk.recentFallback && (score < floor || score > 1.00001))
    ) {
      if (lexical) rejected++
      continue
    }
    if (
      !identity.hasClues ||
      (!direct && (chunk.recentFallback || score < floor + 0.02)) ||
      (time && !time.matches(record)) ||
      !evidence(record, !chunk.recentFallback && score >= floor + 0.07)
    ) {
      rejected++
      continue
    }
    const target = chunk.recentFallback ? recentHits : hits
    target.push({ chunk, record, score, lexical })
  }
  hits.sort((a, b) => b.score - a.score || b.chunk.turn - a.chunk.turn)
  const seen = new Set(recent.map(exchangeKey))
  const ignored = time ? legacyAlternatives(hits, time.current) : undefined
  const possible = hits.filter((hit) => !ignored?.has(hit) && !seen.has(exchangeKey(hit.chunk)))
  identity.resolveTies(possible)
  const conflicts = sceneConflicts(draft, possible)
  const accepted = new Set<number>()
  const preferred = new Set<number>()
  const additions: RankedRecall[] = []
  let best: number | undefined
  for (const hit of hits) {
    const { chunk, score, lexical } = hit
    const key = exchangeKey(chunk)
    if (ignored?.has(hit) || conflicts.has(chunk.turn) || seen.has(key) || !identity.allows(hit)) continue
    seen.add(key)
    best ??= score
    const tight = score >= best - 0.01
    if (!tight && (!lexical?.direct.length || score < best - 0.025)) continue
    if (lexical) {
      accepted.add(chunk.turn)
      if (tight && lexical.direct.length) preferred.add(chunk.turn)
    } else if (additions.length < 2) {
      additions.push({ chunk, source: 'semantic', keywords: [], direct: [], score: Math.round(score * 100) })
    }
  }
  rejected += hits.length - accepted.size - additions.length
  for (const hit of recentHits.sort((a, b) => b.score - a.score || b.chunk.turn - a.chunk.turn)) {
    if (identity.allows(hit)) accepted.add(hit.chunk.turn)
    else rejected++
  }
  const selected = eligible
    .filter((m) => accepted.has(m.chunk.turn))
    .map((m) => (m.chunk.recentFallback ? m : { ...m, semantic: true as const }))
  const pool = [...selected, ...additions]
  // Initial preference only. Later slots rebalance after every accepted
  // excerpt, using the terms that actually fit with the earlier selections.
  function first(planned: RankedRecall[], represented: Map<string, number>) {
    const priority = selected.filter((m) => m.chunk.recentFallback || preferred.has(m.chunk.turn))
    const head =
      balancedOrder(priority, represented, 1)[0] ?? pool.find((m) => semantic.get(m.chunk.turn) === best)
    if (!head || head === planned[0]) return planned
    return [head, ...planned.filter((m) => m !== head)].slice(0, planned.length)
  }
  return { pool, rejected, first }
}
