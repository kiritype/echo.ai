import type { Bot } from '../../../shared/types.ts'

export function Portrait({ bot, className = '' }: { bot: Pick<Bot, 'cover' | 'title'>; className?: string }) {
  return bot.cover ? (
    <img className={'portrait ' + className} src={bot.cover} alt="" loading="lazy" decoding="async" />
  ) : (
    <span className={'portrait placeholder ' + className} aria-hidden="true">
      {Array.from(bot.title)[0]}
    </span>
  )
}
