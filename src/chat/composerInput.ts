import { protectedRanges } from '../../shared/chat/names.ts'
import { quotedText } from '../shared/ui/quotes.ts'

type Run = { text: string; kind?: 'thought' | 'dialogue' | 'action'; italic?: true }

// The mirror must contain the exact textarea value. Process emphasis and
// dialogue independently so an action can contain speech and vice versa.
export function composerRuns(input: string, dialogue: boolean) {
  const runs: Run[] = []
  function prose(text: string) {
    const actions = text.matchAll(/(?<![\\*])\*(?!\*)[^*\n]+\*(?!\*)/g)
    const quotes = quotedText(text)
    let action = actions.next().value
    let quote = dialogue ? quotes.next().value : undefined
    let offset = 0
    while (offset < text.length) {
      const inAction = action && offset >= action.index
      const inQuote = quote && offset >= quote.start
      const actionEnd = action ? action.index + action[0].length : text.length
      const end = Math.min(
        action && !inAction ? action.index : actionEnd,
        quote ? (inQuote ? quote.end : quote.start) : text.length,
      )
      const run: Run = { text: text.slice(offset, end) }
      if (quote && inQuote) {
        run.kind = quote.kind
        if (inAction) run.italic = true
      } else if (inAction) run.kind = 'action'
      runs.push(run)
      offset = end
      if (action && end === actionEnd) action = actions.next().value
      if (quote && end === quote.end) quote = quotes.next().value
    }
  }
  let cursor = 0
  for (const { start, end } of protectedRanges(input)) {
    prose(input.slice(cursor, start))
    runs.push({ text: input.slice(start, end) })
    cursor = end
  }
  prose(input.slice(cursor))
  return runs
}

export function enterSends(
  event: Pick<KeyboardEvent, 'key' | 'shiftKey' | 'isComposing' | 'keyCode'>,
  mobile: boolean,
) {
  // Some IMEs clear isComposing before the keydown that commits the last syllable.
  return !mobile && event.key === 'Enter' && !event.shiftKey && !event.isComposing && event.keyCode !== 229
}
