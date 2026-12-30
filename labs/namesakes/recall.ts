import { characterNameKey as normalize } from '../../shared/types.ts'
import type { NamesakeHit, RecallPerson } from '../../shared/characters/namesakeMemory.ts'

// Only apply a description of a job when a namesake's registered roles or
// aliases support it. A bare object elsewhere in the scene isn't an identity.
const roles: [RegExp, RegExp][] = [
  [
    /인쇄소|인쇄공|인쇄업|인쇄사/u,
    /인쇄소|인쇄공|인쇄업|인쇄사|(?:책|신문|전단|포스터|명함).{0,5}(?:찍어\s*내|인쇄하)/u,
  ],
  [
    /사진사|사진작가|카메라맨|포토그래퍼/u,
    /사진사|사진작가|포토그래퍼|카메라맨|카메라.{0,8}(?:들|메|찍|촬영)|사진.{0,6}(?:찍|촬영)/u,
  ],
  [
    /이발사|이발소|바버/u,
    /이발사|이발소|바버|(?:남자|남성).{0,5}머리.{0,4}(?:깎|자르|다듬)|수염.{0,4}(?:밀|깎|다듬)/u,
  ],
  [/미용사|미용실|헤어디자이너/u, /미용사|미용실|헤어 ?디자이너|파마.{0,4}(?:하|해|말)/u],
  [
    /제빵|제과|빵집|파티시에/u,
    /제빵|제과|빵집|파티시에|(?:빵|과자|케이크).{0,6}(?:굽|구워|만드)|오븐.{0,6}일하/u,
  ],
  [/목수|목공/u, /목수|목공|(?:가구|책상|의자).{0,6}(?:짜|만드)|(?:나무|목재).{0,6}(?:깎|다듬)/u],
  [/사서|도서관/u, /사서|도서관.{0,6}(?:일하|근무)|책.{0,4}대출해/u],
  [/화가|미술가/u, /화가|미술가|그림.{0,4}(?:그리|그려)/u],
  [/의사|의원장/u, /의사|의원장|환자.{0,4}(?:진료|수술|진찰)/u],
  [/교사|교수|선생님/u, /교사|교수|학생.{0,4}(?:가르치|가르쳐)/u],
  [/고고학/u, /고고학|(?:유물|유적).{0,5}발굴/u],
  [/지질학/u, /지질학|(?:암석|지층).{0,5}(?:조사|연구)/u],
]

function describedBy(draft: string, name: string, group: RecallPerson[], aliases: Map<string, string[]>) {
  const index = draft.indexOf(name)
  if (index < 0) return []
  const prefix =
    draft
      .slice(Math.max(0, index - 32), index)
      .split(/[.!?,]/u)
      .at(-1) ?? ''
  const clues = roles.filter(([, clue]) => clue.test(prefix))
  const candidates = group.filter((person) =>
    clues.some(([role]) => aliases.get(person.id)?.some((alias) => role.test(alias))),
  )
  return candidates.length === 1 ? candidates : []
}

// An explicit label wins over a shared name. A compound role can be
// identified by one unique noun, even when an honorific follows it.
export function namesakeRecall(
  draft: string,
  people: readonly RecallPerson[],
  names: Set<string>,
  mentioned: (text: string, keys: Set<string>) => Set<string>,
) {
  const groups = new Map<string, RecallPerson[]>()
  const keys = new Set(names)
  const aliases = new Map<string, string[]>()
  for (const person of people) {
    const name = normalize(person.name)
    const group = groups.get(name) ?? []
    group.push(person)
    groups.set(name, group)
    const words = person.keywords
      .flatMap((keyword) => {
        const full = normalize(keyword)
        return [full, ...full.split(' ').filter((word) => word.length >= 2)]
      })
      .filter((word) => word && word !== name)
    aliases.set(person.id, words)
    for (const word of words) keys.add(word)
  }
  const hits = mentioned(draft, keys)
  const named = new Set([...names].filter((name) => hits.has(name)))
  const groupsToChoose: {
    ids: Set<string>
    target?: string
    ambiguous?: boolean
    name: string
    labelled: Map<string, string>
    distinctive: Map<string, string | null>
  }[] = []
  for (const [name, group] of groups) {
    if (group.length < 2) continue
    const labelled = new Map(group.map((p) => [normalize(p.label), p.id]))
    labelled.delete(name)
    const labels = group.filter((p) => labelled.has(normalize(p.label)) && draft.includes(normalize(p.label)))
    const unique = new Map<string, string | null>()
    for (const p of group) {
      for (const key of new Set(aliases.get(p.id))) {
        unique.set(key, unique.has(key) ? null : p.id)
      }
    }
    const pointed = new Set([...unique].filter(([word]) => hits.has(word)).map(([, id]) => id))
    const exact = labels.length ? labels : group.filter((p) => pointed.has(p.id))
    const matches = exact.length || !named.has(name) ? exact : describedBy(draft, name, group, aliases)
    // With no distinguishing alias, let the strongest admissible scene pick
    // one person. An explicit request for multiple people stays unrestricted.
    if (matches.length === 1 || (!matches.length && named.has(name))) {
      const target = matches[0]
      groupsToChoose.push({
        ids: new Set(group.map((p) => p.id)),
        target: target?.id,
        name,
        labelled,
        distinctive: unique,
      })
    }
  }
  // When labels are missing from the question, do not guess between different
  // actors inside the same narrow similarity band. Recency cannot break an identity tie.
  function resolveTies(sorted: readonly NamesakeHit[]) {
    for (const group of groupsToChoose) {
      if (group.target) continue
      let first: number | undefined
      const actors = new Set<string>()
      for (const hit of sorted) {
        if (first !== undefined && hit.score < first - 0.01) break
        const ids = hit.record.characterIds?.filter((id) => group.ids.has(id))
        if (ids?.length !== 1) continue
        first ??= hit.score
        actors.add(ids[0])
      }
      group.ambiguous = actors.size > 1
    }
  }
  // Facts and legacy chunks lack stable IDs. A display label is stronger
  // evidence than an unambiguous role. Shared titles resolve neither.
  function matchesText(group: (typeof groupsToChoose)[number], text: string) {
    const bound = [...group.labelled].filter(([label]) => text.includes(label))
    if (bound.length) return bound.some(([, id]) => id === group.target)
    const terms = mentioned(text, new Set(group.distinctive.keys()))
    const actors = new Set([...terms].map((word) => group.distinctive.get(word)).filter(Boolean))
    return actors.size === 1 && actors.has(group.target)
  }
  const allows = (hit: NamesakeHit) => {
    const ids = hit.record.characterIds ?? []
    for (const group of groupsToChoose) {
      if (!ids.some((id) => group.ids.has(id))) {
        // Legacy excerpts can have a shared name but no stable ID. An explicit
        // request for one namesake needs corroborating text in that case.
        const text = normalize([hit.record.summary, ...hit.record.characters, ...hit.record.facts].join(' '))
        if (group.target && text.includes(group.name) && !matchesText(group, text)) return false
        continue
      }
      if (group.ambiguous) return false
      if (group.target && !ids.includes(group.target)) return false
    }
    // Called in descending similarity order, after all other evidence checks.
    for (const group of groupsToChoose) {
      if (group.target) continue
      const actors = ids.filter((id) => group.ids.has(id))
      if (actors.length === 1) group.target = actors[0]
    }
    return true
  }
  // Facts can be labelled by an ID-bearing name, a plain name or a role
  // in the content. Unrelated properties are left for the topic filter.
  function allowsFact(subject: string, text: string, referents: Set<string>) {
    for (const group of groupsToChoose) {
      if (!referents.has(group.name)) continue
      if (!group.target) return false
      const explicit = [...group.labelled].find(([label]) => subject.includes(label))
      if (explicit ? explicit[1] !== group.target : !matchesText(group, text)) return false
    }
    return true
  }
  return { named, allows, allowsFact, resolveTies }
}
