import { characterNameKey, type Character, type Prefs } from '../types.ts'

// Preserve single-character chats unless the title explicitly identifies a simulator.
// A room's choice always wins, including when the work is later renamed.
export function useWorkTitle(title: string, prefs: Pick<Prefs, 'useWorkTitle'> = {}) {
  return prefs.useWorkTitle ?? !/시뮬|\bsimulat(?:or|ion)\b/i.test(title)
}

export function workTitleParticipant(
  title: string,
  prefs: Pick<Prefs, 'useWorkTitle'>,
  characters: readonly Pick<Character, 'name' | 'portable'>[],
) {
  if (!title || !useWorkTitle(title, prefs)) return
  if (prefs.useWorkTitle === undefined && characters.some((c) => !c.portable)) return
  const key = characterNameKey(title)
  if (!characters.some((c) => characterNameKey(c.name) === key)) return title
}

export type RoomPerson = {
  subject: string
  name: string
  kind: 'persona' | 'cast' | 'npc'
  active: boolean
  avatar?: string
  role?: string
}
