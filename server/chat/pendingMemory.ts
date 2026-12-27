import { isDeepStrictEqual } from 'node:util'
import { relationPair } from '../../shared/characters/characterNames.ts'
import {
  characterNameKey,
  currentFact,
  factKey,
  type Memory,
  type Prefs,
  type TurnChunk,
} from '../../shared/types.ts'

export type SavedEdits = { base: Memory; saved: Memory }

// A manual "register in this room" performed after dispatch already updated
// history. Extend exactly that binding to the in-flight recorder's new rows.
// Vault copies can have the same name without being the same participant.
export function bindPromotions(before: Prefs, after: Prefs, memory: Memory, chunks: TurnChunk[]) {
  const known = new Set(before.guestCharacters?.map((guest) => guest.id))
  const promoted = new Map<string, string>()
  for (const guest of after.guestCharacters ?? []) {
    if (!guest.actorSource && !known.has(guest.id)) promoted.set(characterNameKey(guest.name), guest.id)
  }
  if (!promoted.size) return memory
  const lookup = (name: string) => promoted.get(characterNameKey(name))
  for (const chunk of chunks) {
    if (!chunk.unregistered) continue
    const pending = chunk.unregistered.filter((label) => {
      const id = lookup(label)
      if (!id) return true
      chunk.participants ??= []
      chunk.participants.push({ label, id })
      return false
    })
    if (pending.length) chunk.unregistered = pending
    else delete chunk.unregistered
  }
  return {
    ...memory,
    relations: memory.relations.map((r) => ({
      ...r,
      fromId: r.fromId ?? lookup(r.from),
      toId: r.toId ?? lookup(r.to),
    })),
  }
}

// Model observations can have new IDs, even when they supersede an entry
// the user just changed or deleted. Reserve both the old and new identities.
function edits<T extends { id: string }>(base: T[], saved: T[], keys: (entry: T) => string[]) {
  const before = new Map(base.map((entry) => [entry.id, entry]))
  const after = new Map(saved.map((entry) => [entry.id, entry]))
  const touched = new Set<string>()
  const reserved = new Set<string>()
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const old = before.get(id)
    const next = after.get(id)
    if (isDeepStrictEqual(old, next)) continue
    touched.add(id)
    for (const entry of [old, next]) {
      if (entry) for (const key of keys(entry)) reserved.add(key)
    }
  }
  return {
    reserved,
    apply(
      proposed: T[],
      dependsOn?: (entry: T) => string | undefined,
      replayKey?: (entry: T) => string | undefined,
    ) {
      const result: T[] = []
      // A rewind starts with earlier, valid observations. A deletion by ID
      // must not also end a different fact that preceded the deleted one.
      const manual = new Set(
        replayKey &&
          saved
            .filter((e) => touched.has(e.id))
            .map(replayKey)
            .filter(Boolean),
      )
      for (const entry of proposed) {
        if (touched.has(entry.id)) continue
        if (replayKey) {
          if (!manual.has(replayKey(entry))) result.push(entry)
          continue
        }
        const prior = dependsOn?.(entry)
        if ((prior && touched.has(prior)) || keys(entry).some((key) => reserved.has(key))) {
          const current = after.get(entry.id)
          if (current) result.push(current)
        } else result.push(entry)
      }
      // Keep manual rows in their original order, including entries that
      // were added during a retry and don't exist in the rewound snapshot.
      for (const [index, entry] of saved.entries()) {
        if (touched.has(entry.id)) result.splice(index, 0, entry)
      }
      return result
    },
  }
}

/** Apply only the user's changes since dispatch over a delayed write. */
export function preserveEdits(
  base: Memory,
  saved: Memory,
  proposed: Memory,
  chunks: TurnChunk[] = [],
  mode: 'record' | 'rewind' = 'record',
): Memory {
  if (isDeepStrictEqual(base, saved)) return proposed
  const facts = edits(base.facts, saved.facts, (f) => {
    const state = factKey(f)
    const text = 'text:' + characterNameKey(f.content)
    return state ? [state, text] : [text]
  }).apply(
    proposed.facts,
    (f) => f.replaces,
    mode === 'rewind' ? (f) => (currentFact(f) ? factKey(f) : undefined) : undefined,
  )
  const changes = edits(base.relations, saved.relations, (r) => [relationPair(r)])
  const relations = changes.apply(
    proposed.relations,
    undefined,
    mode === 'rewind' ? (r) => relationPair(r) : undefined,
  )
  const validFacts = new Set(facts.map((fact) => fact.id))
  for (const chunk of chunks) {
    chunk.factIds = chunk.factIds.filter((id) => validFacts.has(id))
    const owners = new Map(chunk.participants?.map(({ label, id }) => [label, id]))
    chunk.relations = chunk.relations.filter(
      ({ from, to }) =>
        !changes.reserved.has(relationPair({ from, to, fromId: owners.get(from), toId: owners.get(to) })),
    )
  }
  return {
    summary: base.summary === saved.summary ? proposed.summary : saved.summary,
    facts,
    relations,
  }
}
