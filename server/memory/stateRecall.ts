import {
  characterNameKey as normalize,
  currentFact,
  factKey,
  type ContextChunk,
  type MemoryFact,
} from '../../shared/types.ts'
import { answerEvidence, isLookup } from './recallEvidence.ts'
import { ambiguousNames, identifyPeople, plainFacts, type Person } from './recallPeople.ts'
import { visibleTerms } from './recallRank.ts'

// A time word on its own is not a request for every property of the character.
// These are query aliases, not a reason to merge different stored properties.
const topics = [
  {
    key: /^(?:거주지|주소|집|주거지|사는 곳|거처|residence|home|address)$/u,
    query:
      /거주지|주소|거처|보금자리|사택|(?:^|\s)(?:첫|옛|새)?집(?:[이에은을의도]|\s|[?]|$)|(?:어디|어느 곳).{0,6}(?:살|사니|사는|지내)|(?:살았?던|사는)\s*곳|이사(?:하기)?\s*전|\b(?:home|address|residence|live[ds]?)\b/u,
  },
  {
    key: /^(?:직업|생업|직종|occupation|job)$/u,
    query:
      /직업|생업|직종|먹고\s*살|무슨\s*일(?:을|로|이야)?\s*(?:하|해|했)|일[을이]\s*바꾸|\b(?:job|occupation)\b/u,
  },
  {
    key: /^(?:주인|소유자|소유주|owner)$/u,
    query: /주인|소유자|소유주|누구\s*(?:거|것)|\bown(?:er|s|ed)\b/u,
  },
  {
    key: /^(?:보관\s*(?:장소|위치)|위치|소재지|location)$/u,
    query: /위치|소재지|보관\s*장소|\blocation\b/u,
  },
  {
    key: /^(?:이름|명칭|옛 이름|name)$/u,
    query: /이름|명칭|뭐라고\s*불|어떻게\s*불|\b(?:name|called)\b/u,
  },
]

function timeRequested(text: string) {
  const at = text.match(/(?:^|\s)(\d{1,7})\s*턴(?:에|의|에는|쯤|째|당시|\s|$)/u)
  const first = /처음|최초|맨\s*처음|(?:^|\s)(?:첫|원래|초기)|\b(?:first|originally)\b/u.test(text)
  const past =
    !!at ||
    first ||
    /이전|예전|옛날|과거|당시|직전|(?:^|\s)옛|(?:기|이사|이직|전직|변경|이동)\s*전(?:에|엔|의|\s|[?]|$)|\b(?:previous(?:ly)?|formerly|before)\b/u.test(
      text,
    )
  const current = /지금|현재|요즘|이제|최신|최종|최근|바뀐\s*뒤|\b(?:now|currently|latest)\b/u.test(text)
  return { first, past, current, at: at ? Number(at[1]) : undefined }
}

type Target = { id: string; source: 'past' | 'current'; evidence: string }
export type StateSearch = {
  targets: Map<number, Target[]>
  matches: (chunk: ContextChunk) => boolean
}

// This is a projection of the supplied room prefix, never a second history.
// Resolve the requested version before applying exclusions or token limits.
// An unavailable first record must not turn the next address into the first.
export function stateRecall(
  raw: string,
  stored: MemoryFact[],
  people: Person[],
  through: number,
  excluded?: Map<number, string>,
  distinguishNamesakes = false,
) {
  const draft = normalize(raw)
  const identity = identifyPeople(draft, people, undefined, distinguishNamesakes)
  const directory = new Map(people.map((p) => [p.label, p]))
  const ambiguous = distinguishNamesakes ? new Set<string>() : ambiguousNames(directory)
  const facts = plainFacts(stored, directory, ambiguous)
  const evidence = answerEvidence(draft)
  const allowed = (f: MemoryFact) =>
    identity.allowsFact(f.subject, f.content) && evidence(f.content, f.attribute)
  const time = timeRequested(draft)
  const scope = facts.filter(
    (f) => !f.pending && !f.manual && !f.pinned && f.subject && f.attribute && f.validFrom,
  )
  const labels = new Map(people.map((p) => [normalize(p.label), normalize(p.name)]))
  const subject = (f: MemoryFact) => labels.get(normalize(f.subject!)) ?? normalize(f.subject!)
  const plain = draft.replace(/([가-힣])\s*(?:씨|님)(?=[이가은는의\s]|$)/gu, '$1')
  const terms = visibleTerms(plain, new Set(scope.map(subject)))
  if (/연극\s*단체/u.test(plain) && scope.some((f) => subject(f) === '극단')) terms.add('극단')
  const relevant = topics.filter((t) => t.query.test(draft))
  const groups = new Map<string, MemoryFact[]>()
  const targets = new Map<number, Target[]>()
  const selected = new Set<string>()
  const attributes = new Set(scope.map((f) => normalize(f.attribute!)))
  const exact = visibleTerms(draft, attributes)
  const requested = (attribute: string) =>
    exact.has(normalize(attribute)) || relevant.some((t) => t.key.test(normalize(attribute)))
  const lookup = isLookup(draft)
  // A shared subject cannot be recovered by falling back to the newest
  // narrative after its two separately owned state histories were excluded.
  const ambiguousTopic =
    lookup &&
    [...identity.named].some((name) => ambiguous.has(name)) &&
    (relevant.length > 0 ||
      stored.some(
        (f) =>
          f.subject &&
          ambiguous.has(normalize(f.subject)) &&
          f.attribute &&
          draft.includes(normalize(f.attribute)),
      ))
  const outside = lookup && time.at !== undefined && (time.at < 1 || time.at > through)
  const specific =
    lookup && (time.past || time.current) && terms.size > 0 && (relevant.length > 0 || exact.size > 0)
  if (specific) {
    for (const f of scope) {
      if (!terms.has(subject(f)) || !requested(f.attribute!) || !identity.allowsFact(f.subject, f.content))
        continue
      const key = factKey(f)!
      const group = groups.get(key) ?? []
      group.push(f)
      groups.set(key, group)
    }
  }
  for (const group of groups.values()) {
    if (outside) continue
    group.sort((a, b) => a.validFrom! - b.validFrom!)
    const prior = group.filter((f) => !currentFact(f))
    const chosen =
      time.at !== undefined
        ? group.find(
            (f) => f.validFrom! <= time.at! && (f.validUntil === undefined || time.at! < f.validUntil),
          )
        : time.first
          ? (prior[0] ?? (/첫\s*|처음|최초/u.test(group[0].content) ? group[0] : undefined))
          : prior.at(-1)
    for (const f of [time.past && chosen, time.current && group.find(currentFact)]) {
      if (!f || selected.has(f.id) || !allowed(f)) continue
      selected.add(f.id)
      const turn = f.validFrom!
      const source = currentFact(f) ? 'current' : 'past'
      const target = targets.get(turn) ?? []
      const period = currentFact(f)
        ? `현재(${turn}턴부터)`
        : `변경 전(${turn}~${f.validUntil! - 1}턴, 현재는 종료)`
      const evidence = `${f.subject}의 ${period} ${f.attribute}에 대한 당시 기록: ${f.content}`
      target.push({ id: f.id, source, evidence })
      targets.set(turn, target)
    }
  }
  const topicMatch = (text: string) =>
    [...exact].some((a) => text.includes(a)) || relevant.some((t) => t.query.test(text))
  const liveFacts = facts.filter((f) => {
    if (!currentFact(f)) return false
    if (f.pinned || f.manual) return true
    if (outside) return false
    if (f.validFrom && excluded?.get(f.validFrom) === 'exclude') return false
    if (!allowed(f)) return false
    if (groups.size) return selected.has(f.id)
    // A paraphrased topic may still be found in a past chunk. Do not
    // independently supply today's value just because the name matched.
    if (lookup && time.past && !time.current && f.attribute && f.subject && terms.has(subject(f)))
      return false
    return !specific || (f.attribute ? requested(f.attribute) : topicMatch(normalize(f.content)))
  })
  const search: StateSearch = {
    targets,
    matches(chunk) {
      if (outside || groups.size || ambiguousTopic) return false
      if (!specific) return true
      // Keep a narrative-only fallback for old rooms, but not a different
      // property whose only connection to the question is the same name.
      const text = normalize([chunk.summary, ...chunk.facts].join('\n'))
      return topicMatch(text)
    },
  }
  const directFacts = lookup && (terms.size > 0 || visibleTerms(plain, new Set(labels.values())).size > 0)
  return { liveFacts, search, directFacts }
}
