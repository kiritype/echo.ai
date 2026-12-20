import type { Library } from '../../shared/types.ts'
import { matches } from '../shared/works.ts'

export type LibraryTab = 'works' | 'rooms'

// Search both lists together. Selecting a cover only narrows the sessions, and the
// count on a cover always describes the whole work, even for a single matching room.
export function libraryView(
  { bots, rooms }: Pick<Library, 'bots' | 'rooms'>,
  { query, group, stars, studio }: { query: string; group: string; stars: boolean; studio: boolean },
) {
  const needle = query.trim().toLowerCase()
  const scope = stars ? bots.filter((b) => b.favorite) : bots
  const byId = new Map(scope.map((b) => [b.id, b]))
  const selected = byId.get(group)
  const matching = new Set(scope.filter((b) => matches(b, needle, studio)).map((b) => b.id))
  const counts = new Map<string, number>()
  const roomMatches = new Set<string>()
  const sessions = rooms.filter((room) => {
    const id = room.botId
    if (!byId.has(id)) return false
    counts.set(id, (counts.get(id) ?? 0) + 1)
    if (!matching.has(id)) {
      if (!(room.title + ' ' + room.last).toLowerCase().includes(needle)) return false
      roomMatches.add(id)
    }
    return !selected || selected.id === id
  })
  const works = scope.filter((b) => matching.has(b.id) || roomMatches.has(b.id))
  return { works, sessions, counts, selected, byId }
}
