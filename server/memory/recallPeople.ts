import { characterNameKey as normalize, type ContextChunk, type MemoryFact } from '../../shared/types.ts'
import type { RecallPerson as Person } from '../../shared/characters/namesakeMemory.ts'
import { localKeywords, visibleTerms, type Exchange } from './recallRank.ts'
import { namesakeRecall } from '../../labs/namesakes/recall.ts'

export type { Person }
export type Hit = { chunk: Exchange; record: ContextChunk; score: number }
type Participants = ReadonlyMap<string, { id?: string; name?: string } | boolean>

// Resolve only registered labels. A literal name like "연 [작가]" is user data.
export function plainNames(text: string, participants: Participants) {
  if (!text.includes('[')) return text
  for (const [label, person] of participants) {
    if (typeof person !== 'object') continue
    const { name } = person
    if (name && label && name !== label) text = text.replaceAll(label, () => name)
  }
  return text
}

// The directory reserves labels for disabled namesakes and player collisions too.
export function ambiguousNames(participants: Participants) {
  const names = new Set<string>()
  const literals = new Set<string>()
  for (const [label, person] of participants) {
    literals.add(normalize(label))
    if (typeof person === 'object' && person.name && person.name !== label) {
      names.add(normalize(person.name))
      names.add(normalize(label))
    }
  }
  // A recorder may have wrapped the bare name. Keep an actual character
  // named "[연]" independent when two different people are named "연".
  for (const name of [...names]) {
    if (!literals.has('[' + name + ']')) names.add('[' + name + ']')
  }
  return names
}

// Project only at read time. Never collapse two actors into one state history.
// Pinned and manually written facts remain explicit choices in the current prompt.
export function plainFacts(
  facts: MemoryFact[],
  participants: Participants,
  ambiguous = ambiguousNames(participants),
) {
  if (!ambiguous.size) return facts
  const clean = (text: string) => plainNames(text, participants)
  return facts
    .filter((f) => f.pinned || f.manual || !f.subject || !ambiguous.has(normalize(f.subject)))
    .map((f) => ({
      ...f,
      content: clean(f.content),
      keywords: f.keywords.map(clean),
      ...(f.subject && { subject: clean(f.subject) }),
      ...(f.attribute && { attribute: clean(f.attribute) }),
    }))
}

function honorifics(text: string) {
  return text.replace(
    /([가-힣])\s*(?:님|씨|이네|이랑|랑|이)(?:께서|께|에게|한테|은|는|이|가|을|를|의|도)?(?=$|[^\p{L}])/gu,
    '$1',
  )
}

function mentioned(text: string, keys: Set<string>) {
  const plain = honorifics(text)
  return visibleTerms(plain === text ? text : text + '\n' + plain, keys)
}

export function identifyPeople(
  raw: string,
  people: Person[],
  vocabulary = people.map((p) => p.name),
  distinguishNamesakes = false,
) {
  const names = new Set(vocabulary.map(normalize).filter(Boolean))
  const draft = normalize(raw)
  const match = distinguishNamesakes ? namesakeRecall(draft, people, names, mentioned) : undefined
  const named = match?.named ?? mentioned(draft, names)
  const namedIds = new Set(people.filter((p) => named.has(normalize(p.name))).map((p) => p.id))
  const allows = (hit: Hit) => {
    const ids = hit.record.characterIds ?? []
    if (
      named.size &&
      !ids.some((id) => namedIds.has(id)) &&
      !mentioned(hit.chunk.input + '\n' + hit.chunk.answer, named).size
    )
      return false
    return match?.allows(hit) ?? true
  }
  function allowsFact(label: string | undefined, content = '') {
    const subject = normalize(label ?? '')
    const text = normalize(subject + ' ' + content)
    const referents = mentioned(text, names)
    if (named.size && referents.size && ![...referents].some((name) => named.has(name))) return false
    return match?.allowsFact(subject, text, referents) ?? true
  }
  function resolveTies(sorted: Hit[]) {
    match?.resolveTies(sorted)
  }
  const clues = localKeywords(honorifics(draft)).filter(
    (word) => !names.has(word) && !/^(?:누구|누군|어디|말이야|있잖아)/u.test(word),
  )
  return { allows, allowsFact, resolveTies, named, hasClues: !!clues.length }
}
