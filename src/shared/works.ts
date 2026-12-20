import type { Bot } from '../../shared/types.ts'

export function blank(): Bot {
  return {
    id: crypto.randomUUID(),
    title: '',
    description: '',
    cover: '',
    tags: [],
    prompt: '',
    greeting: '',
    characters: [],
    lore: [],
    images: [],
    components: [],
  }
}
export const preview = (s: string) =>
  s
    .replace(/```[\s\S]*$/g, '')
    .replace(/!\[.*?\]\(.*?\)|<[^>]*>|[*#|_]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
export function visibleCharacters(bot: Bot, studio = false) {
  return studio ? bot.characters : bot.characters.filter((person) => person.enabled !== false)
}
export function matches(bot: Bot, search: string, studio = false) {
  const query = search.toLowerCase().trim().replace(/^#/, '')
  if (!query) return true
  const cast = visibleCharacters(bot, studio)
  return [bot.title, bot.description, ...cast.map((c) => c.name), ...bot.tags].some((v) =>
    v.toLowerCase().includes(query),
  )
}
