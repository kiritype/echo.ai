import { narrative } from '../../shared/chat/narrative.ts'

export const sceneTextLimit = 2000

// Use only the selected answer, never the user message, system prompt,
// original image URLs, widget code, memory or preceding turns.
function sceneText(text: string) {
  return narrative(text)
    .replace(/<!--[\s\S]*?(?:-->|$)|<(script|style)\b[^>]*>[\s\S]*?(?:<\/\1\s*>|$)/gi, ' ')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/~~~[\s\S]*?(?:~~~|$)/g, ' ')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/[^\s]+|\/(?:images|uploads)\/[^\s]+/gi, ' ')
    // A pasted or older draft may end halfway through a widget's props.
    .replace(/(?:^|\n) {0,3}<[A-Z]\w*\s+\w+\s*=[^>]*$/, ' ')
    .replace(/<[^>\n]+>/g, ' ')
    .trim()
}

export function sceneExcerpt(text: string) {
  return sceneText(text).replace(/[\t ]+/g, ' ')
}

// Filter the entire reply before shortening it. The textarea counts UTF-16 units.
export function sceneDraft(answer: string) {
  const text = sceneText(answer)
  if (text.length <= sceneTextLimit) return text
  const gap = ' … '
  const budget = sceneTextLimit - gap.length
  const start = Math.floor(budget * 0.38)
  const head = text.slice(0, start).replace(/[\uD800-\uDBFF]$/, '')
  const tail = text.slice(start - budget).replace(/^[\uDC00-\uDFFF]/, '')
  return head + gap + tail
}
