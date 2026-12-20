import { characterNameKey, type Bot, type Character, type Prefs } from '../types.ts'

// Keep disabled entries present so the prompt builder can exclude their stored relationships too.
type RoomCast = Pick<Prefs, 'disabledCharacterIds' | 'guestCharacters' | 'guestImages'>

export function combinedBot(bot: Bot, prefs: RoomCast): Bot {
  if (!prefs.guestCharacters?.length && !prefs.guestImages?.length) return bot
  return {
    ...bot,
    characters: [...bot.characters, ...(prefs.guestCharacters ?? [])],
    images: [...bot.images, ...(prefs.guestImages ?? [])],
  }
}

export function forRoom(work: Bot, prefs: RoomCast): Bot {
  const bot = combinedBot(work, prefs)
  if (!prefs.disabledCharacterIds?.length) return bot
  const off = new Set(prefs.disabledCharacterIds)
  return { ...bot, characters: bot.characters.map((c) => (off.has(c.id) ? { ...c, enabled: false } : c)) }
}

export const groupKey = (person: Character) => characterNameKey(person.group ?? '')

export function groupCast(people: Character[]) {
  const groups = new Map<string, { key: string; name: string; members: Character[] }>()
  for (const person of people) {
    const key = groupKey(person)
    let group = groups.get(key)
    if (!group) {
      group = { key, name: person.group?.trim() || '미분류', members: [] }
      groups.set(key, group)
    }
    group.members.push(person)
  }
  // Display ungrouped people last without reordering the saved cast or changing the lead.
  return [...groups.values()].sort((a, b) => Number(!a.key) - Number(!b.key))
}

export function editGroup(
  people: Character[],
  previousKey: string,
  name: string,
  members: Set<string>,
): Character[] {
  return people.map((c) => {
    if (members.has(c.id)) return { ...c, group: name.trim() }
    if (previousKey && groupKey(c) === previousKey) {
      const { group, ...rest } = c
      return rest
    }
    return c
  })
}

export function toggleCast(people: Character[], disabled: string[] = [], ids: string[], enabled: boolean) {
  const off = new Set(disabled)
  const known = new Set(people.map((c) => c.id))
  for (const id of ids) {
    if (!known.has(id)) throw Error('등장인물이 변경되었습니다. 채팅방을 다시 열어 주세요.')
    if (enabled) off.delete(id)
    else off.add(id)
  }
  return [...off].filter((id) => known.has(id))
}
