import { characterNameKey, type Memory } from '../types.ts'

type Person = { id: string; name: string }
type Pair = Pick<Memory['relations'][number], 'from' | 'to' | 'fromId' | 'toId'>

// A null entry is ambiguous, including when the name belongs to the player.
function uniquePeople(people: readonly Person[], userName: string) {
  const byName = new Map<string, string | null>([[characterNameKey(userName), null]])
  for (const { name, id } of people) {
    const key = characterNameKey(name)
    byName.set(key, byName.has(key) ? null : id)
  }
  return byName
}

// Keep the actual name unchanged. Include disabled people so toggling them cannot
// change the meaning of another person's label. Reserve literal names first.
export function characterLabels(people: readonly Person[], userName = ''): Map<string, string> {
  const byName = uniquePeople(people, userName)
  const taken = new Set(byName.keys())
  const labels = new Map(people.map(({ id, name }) => [id, name]))
  const duplicates = people.filter(({ name }) => name.trim() && !byName.get(characterNameKey(name)))
  for (const { id, name } of duplicates.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) {
    for (let i = 0; ; i++) {
      const suffix = ' [' + id.slice(0, 6) + (i ? '-' + (i + 1) : '') + ']'
      const label =
        name
          .slice(0, 100 - suffix.length)
          .replace(/[\uD800-\uDBFF]$/, '')
          .trimEnd() + suffix
      const key = characterNameKey(label)
      if (taken.has(key)) continue
      labels.set(id, label)
      taken.add(key)
      break
    }
  }
  return labels
}

export function bindRelations(memory: Memory, people: readonly Person[], userName: string): Memory {
  const byName = uniquePeople(people, userName)
  const relations = memory.relations.map((r) => {
    const fromId = r.fromId ?? byName.get(characterNameKey(r.from))
    const toId = r.toId ?? byName.get(characterNameKey(r.to))
    return { ...r, ...(fromId && { fromId }), ...(toId && { toId }) }
  })
  return { ...memory, relations }
}

function endpoint(name: string, id?: string) {
  return id ? 'id:' + id : 'name:' + characterNameKey(name)
}

export function relationPair(r: Pair): string {
  return JSON.stringify([endpoint(r.from, r.fromId), endpoint(r.to, r.toId)])
}

export function sameEndpoint(r: Pair): boolean {
  return endpoint(r.from, r.fromId) === endpoint(r.to, r.toId)
}
