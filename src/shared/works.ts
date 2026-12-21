import type { Bot, CardSummary } from '../../shared/types.ts'
export { preview } from '../../shared/chat/preview.ts'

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
export function visibleCharacters<T extends CardSummary['characters'][number]>(
  bot: { characters: T[] },
  studio = false,
) {
  return studio ? bot.characters : bot.characters.filter((person) => person.enabled !== false)
}
export function matches(
  bot: Pick<CardSummary, 'title' | 'description' | 'tags' | 'characters'>,
  search: string,
  studio = false,
) {
  const query = search.toLowerCase().trim().replace(/^#/, '')
  if (!query) return true
  const cast = visibleCharacters(bot, studio)
  return [bot.title, bot.description, ...cast.map((c) => c.name), ...bot.tags].some((v) =>
    v.toLowerCase().includes(query),
  )
}
