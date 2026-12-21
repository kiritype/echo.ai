import type { Bot } from '../../shared/types.ts'
import { renderNames, type NameRange } from '../../shared/chat/names.ts'

export function renderOpening(bot: Bot, userName: string, value: string, ranges?: NameRange[]) {
  return renderNames(value, { title: bot.title, userName }, ranges)
}
