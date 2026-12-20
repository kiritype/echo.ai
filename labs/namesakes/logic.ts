import { characterLabels } from '../../shared/characters/characterNames.ts'

type Person = { id: string; name: string }

/** Project display labels without changing the identity map used to protect stored relationships. */
export function displayNames(
  people: readonly Person[],
  enabled = false,
  userName?: string,
  labels?: Map<string, string>,
) {
  return enabled
    ? (labels ?? characterLabels(people, userName))
    : new Map(people.map(({ id, name }) => [id, name]))
}
