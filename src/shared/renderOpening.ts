import { primaryCharacter, type Bot } from '../../shared/types.ts'

export function renderOpening(bot: Bot, userName: string, value: string) {
  const name = primaryCharacter(bot)?.name || bot.title
  return value.replace(/{{(user|char)}}/gi, (_, key: string) =>
    key.toLowerCase() === 'user' ? userName : name,
  )
}
