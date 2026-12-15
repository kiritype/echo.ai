import { resolveAssets, workAssetText } from './gallery.ts'
import type { Bot } from './shared.ts'

// Only prune links the author removed. Never consult the global gallery on a
// routine save, ZIP import or export, even if the Markdown contains a matching path.
export function scopedWorkAssets(bot: Bot): Bot {
  if (!bot.assets && !bot.characters.some((character) => character.assets)) return bot
  return {
    ...bot,
    ...(bot.assets && { assets: resolveAssets(workAssetText(bot), bot.assets).assets }),
    characters: bot.characters.map((character) =>
      character.assets
        ? {
            ...character,
            assets: resolveAssets([character.description, character.role].join('\n'), character.assets)
              .assets,
          }
        : character,
    ),
  }
}
