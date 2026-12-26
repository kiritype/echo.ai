import { t } from '../../i18n/index.ts'
import { currentFact, factKey, type Memory } from '../../../shared/types.ts'

export type Fact = Memory['facts'][number]

export function factPeriod(fact: Fact) {
  const start =
    fact.validFrom === undefined
      ? t('memory.unknownPeriod')
      : fact.validFrom === 0
        ? t('memory.sinceOpening')
        : t('memory.sinceTurn', fact.validFrom)
  if (fact.pending)
    return fact.validFrom === undefined
      ? t('memory.pendingReview')
      : t('memory.suggestedAtTurn', fact.validFrom)
  if (fact.validUntil === undefined) return start
  return t(
    'memory.periodEnded',
    start,
    fact.validUntil === 0 ? t('common.openingScene') : t('chat.turn', fact.validUntil),
  )
}

export function replacedFacts(facts: Fact[], candidate: Fact) {
  const key = factKey(candidate)
  return facts.filter(
    (fact) => currentFact(fact) && (fact.id === candidate.replaces || (key && key === factKey(fact))),
  )
}

// A restored fact starts a new period. The old entry retains its original dates.
export function applyFact(facts: Fact[], candidate: Fact, turn: number): Fact[] {
  const replaced = replacedFacts(facts, candidate)
  const { pending, replaces, validUntil, ...value } = candidate
  // A suggestion referencing an edited fact may lack the user's classification.
  if (pending && !factKey(candidate) && replaced.length === 1 && factKey(replaced[0])) {
    value.subject = replaced[0].subject
    value.attribute = replaced[0].attribute
  }
  const result = facts
    .filter((fact) => !pending || fact.id !== candidate.id)
    .map((fact) => (replaced.includes(fact) ? { ...fact, validUntil: turn } : fact))
  result.push({
    ...value,
    id: pending ? candidate.id : crypto.randomUUID(),
    manual: true,
    pinned: value.pinned || replaced.some((f) => f.pinned),
    validFrom: turn,
  })
  return result
}

export function factLabel(fact: Fact) {
  return fact.subject && fact.attribute ? fact.subject + ' · ' + fact.attribute : ''
}

export function incompleteKey(fact: Fact) {
  return !!fact.subject?.trim() !== !!fact.attribute?.trim()
}

// Ended facts are read-only. Don't move an incomplete edit out of the editor.
export function incompleteFact(fact: Fact) {
  return !fact.content.trim() || incompleteKey(fact) || fact.keywords.some((k) => k.trim().length > 100)
}
