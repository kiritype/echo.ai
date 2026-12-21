import type { Token } from 'marked'
import { isSpeakerFormat } from './speakers.ts'

// Preserve the double-angle notation even in plain reading mode. Otherwise
// Marked parses the middle of <<Luna>> as an HTML element and drops the name.
export const angleLabel = /^<<[\p{L}\p{M}\p{N} ._·・'’()\-]{1,100}>(?:>|$)/u

function simpleText(token: Token): boolean {
  return (
    token.type === 'text' ||
    ((token.type === 'strong' || token.type === 'em' || token.type === 'del') &&
      !!token.tokens?.every(simpleText))
  )
}

// Match the literal prefix in already lexed paragraph lines. Never re-lex the
// rest of a response: image numbering, link definitions and widgets are shared.
export function speakerMatcher(format?: string) {
  if (!format || !isSpeakerFormat(format)) return
  const [before, after] = format.split('NPC')
  return (tokens: Token[]) => {
    const line = tokens.map((token) => token.raw).join('')
    if (!line.startsWith(before) || line.includes('\n')) return
    const end = line.indexOf(after, before.length)
    if (end < 0 || end > before.length + 100) return
    const speaker = line.slice(before.length, end).trim()
    if (/[<>*|\r\n]/.test(speaker) || !/[\p{L}\p{N}]/u.test(speaker)) return
    const rest = line.slice(end + after.length).trimStart()
    if (!rest || !tokens.every(simpleText)) return

    // A prefix may span several tokens, for example **NPC** | followed
    // by plain text. Only plain text can be split in the middle.
    let left = line.length - rest.length
    let i = 0
    while (i < tokens.length && left >= tokens[i].raw.length) left -= tokens[i++].raw.length
    const body = tokens.slice(i)
    if (left) {
      const first = body[0]
      if (first?.type !== 'text' || first.text !== first.raw) return
      const text = first.text.slice(left)
      body[0] = { ...first, raw: text, text }
    }
    return { speaker, body }
  }
}
