import type { Bot, Memory, Prefs } from '../../shared/types.ts'
import { workTitleParticipant } from '../../shared/characters/people.ts'
import { characterNameKey as normalize } from '../../shared/types.ts'
import { renderNames } from '../../shared/chat/names.ts'
import { plainNames } from './recallPeople.ts'
import { characterLabels } from '../../shared/characters/characterNames.ts'

// Korean particles often follow a keyword directly. For Latin words avoid e.g. "cat" in "education".
export function matches(text: string, key: string, exactCode = false) {
  if (!key) return false
  for (let i = text.indexOf(key); i !== -1; i = text.indexOf(key, i + 1)) {
    if (/^[a-z0-9_]/.test(key) && /[a-z0-9_]/.test(text.charAt(i - 1))) continue
    if (/[a-z0-9_]$/.test(key) && /[a-z0-9_]/.test(text.charAt(i + key.length))) continue
    if (exactCode && /^[\p{L}\p{N}_]/u.test(text.slice(i + key.length))) continue
    return true
  }
  return false
}

export function template(bot: Bot, userName: string, length?: number) {
  return (text: string, self?: string) => renderNames(text, { title: bot.title, userName, self, length })
}

// Presence of a link replaces the original profile, even if the lore itself
// is off. An inverse trigger describes when to hide a profile, not an alias.
export function linkedAliases(bot: Bot) {
  const links = new Map<string, string[]>()
  for (const entry of bot.lore) {
    if (!entry.characterId) continue
    const keys = links.get(entry.characterId) ?? []
    if (entry.enabled && !entry.inverse) {
      for (const key of entry.keywords) keys.push(key)
    }
    links.set(entry.characterId, keys)
  }
  return links
}

// Always resolve bound endpoints by the cast member's ID. A removed or disabled
// member's records must never be reassigned to somebody with the same name.
export function visibleRelations(
  bot: Bot,
  memory: Memory,
  userName: string,
  labels: Map<string, string>,
  distinguishNamesakes: boolean,
  directory: Map<string, Participant>,
  prefs: Pick<Prefs, 'useWorkTitle'> = {},
) {
  const active = new Map<string, string>()
  // Unique legacy matches were bound during migration. Any remaining unbound
  // record with a current cast name has no reliable owner.
  const hidden = new Set<string>()
  if (!workTitleParticipant(bot.title, prefs, bot.characters)) hidden.add(normalize(bot.title))
  for (const person of bot.characters) {
    const label = labels.get(person.id)!
    if (person.enabled !== false && (distinguishNamesakes || label === person.name))
      active.set(person.id, label)
    hidden.add(normalize(person.name))
    hidden.add(normalize(label))
  }
  hidden.delete(normalize(userName))
  const display = (name: string, id?: string) =>
    id ? active.get(id) : hidden.has(normalize(name)) ? undefined : name
  const show = (text: string) => (distinguishNamesakes ? text : plainNames(text, directory))
  return memory.relations.flatMap((r) => {
    const from = display(r.from, r.fromId)
    const to = display(r.to, r.toId)
    return from && to ? [{ from, to, label: show(r.label), detail: show(r.detail) }] : []
  })
}

export type Participant = { name: string; id?: string; enabled?: false }

export function participantDirectory(
  bot: Bot,
  userName: string,
  labels = characterLabels(bot.characters, userName),
  includeDisabled = false,
  prefs: Pick<Prefs, 'useWorkTitle'> = {},
) {
  const directory = new Map<string, Participant>()
  if (userName) directory.set(userName, { name: userName })
  const title = workTitleParticipant(bot.title, prefs, bot.characters)
  if (title && normalize(title) !== normalize(userName)) directory.set(title, { name: title })
  for (const { id, name, enabled } of bot.characters) {
    if (enabled !== false) directory.set(labels.get(id)!, { id, name })
    else if (includeDisabled) directory.set(labels.get(id)!, { id, name, enabled })
  }
  return directory
}

export function participants(bot: Bot, userName: string): string[] {
  return [...participantDirectory(bot, userName).keys()]
}
