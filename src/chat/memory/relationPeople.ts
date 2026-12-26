import { t } from '../../i18n/index.ts'
import { characterLabels, relationPair, sameEndpoint } from '../../../shared/characters/characterNames.ts'
import { characterNameKey, type Character, type Memory } from '../../../shared/types.ts'

type Relation = Memory['relations'][number]
type Person = Pick<Character, 'name' | 'id' | 'enabled' | 'avatar'>

// Include former cast members when labelling old records, but never suggest them for a new link.
export function relationPeople(
  characters: Person[],
  userName: string,
  records: Relation[],
  fallback?: string,
  distinguishNamesakes = true,
) {
  const people = new Map(characters.map((c) => [c.id, c]))
  for (const { from, fromId, to, toId } of records) {
    for (const [id, name] of [
      [fromId, from],
      [toId, to],
    ] as const) {
      if (id && !people.has(id)) people.set(id, { id, name, avatar: '', enabled: false })
    }
  }
  const labels = characterLabels([...people.values()], userName)
  const byLabel = new Map<string, Person>()
  const castNames = new Set([...people.values()].map((c) => characterNameKey(c.name)))
  castNames.delete(characterNameKey(userName))
  const ambiguous = new Set<string>()
  const suggestions: string[] = []
  for (const person of people.values()) {
    const label = labels.get(person.id)!
    if (label !== person.name) {
      ambiguous.add(characterNameKey(person.name))
      // Do not offer an ambiguous plain name that could silently link to the wrong ID.
      if (!distinguishNamesakes) continue
    }
    if (person.enabled === false) continue
    byLabel.set(label, person)
    suggestions.push(label)
  }
  ambiguous.delete(characterNameKey(userName))
  if (
    fallback &&
    !castNames.has(characterNameKey(fallback)) &&
    characterNameKey(fallback) !== characterNameKey(userName)
  )
    suggestions.push(fallback)

  function display(name: string, id?: string) {
    if (id) return (distinguishNamesakes ? labels.get(id) : people.get(id)?.name) ?? name
    return castNames.has(characterNameKey(name)) ? t('relationship.unlinkedPerson', name) : name
  }
  function historical(name: string, id?: string) {
    const label = display(name, id)
    return id && people.get(id)?.name !== name ? t('relationship.renamedPerson', name, label) : label
  }
  function select(side: 'from' | 'to', value: string) {
    // Do not normalize a partially typed free-form name: a trailing space may start the next word.
    const person = byLabel.get(value)
    const name = person?.name ?? value
    return side === 'from' ? { from: name, fromId: person?.id } : { to: name, toId: person?.id }
  }
  function unresolved(name: string, id?: string) {
    return !id && ambiguous.has(characterNameKey(name))
  }
  const canLink = (name: string) => byLabel.has(name)
  return { suggestions, display, historical, select, unresolved, canLink }
}

// A past name may refer to several former characters. Never infer an ID on save.
export function cleanRelation(r: Relation): Relation {
  return { ...r, from: r.from.trim(), to: r.to.trim(), label: r.label.trim(), detail: r.detail.trim() }
}

export function reverseRelation(r: Relation) {
  return { ...r, from: r.to, fromId: r.toId, to: r.from, toId: r.fromId }
}

export function nextRelation(
  userName: string,
  people: ReturnType<typeof relationPeople>,
  records: Relation[],
) {
  const pairs = new Set(records.map(relationPair))
  const source = { from: userName, to: '' }
  for (const label of people.suggestions) {
    const pair = { ...source, ...people.select('to', label) }
    if (!sameEndpoint(pair) && !pairs.has(relationPair(pair))) return pair
  }
  return source
}
