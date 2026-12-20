import { matchWidget } from '../../shared/widgets/widgetCall.ts'
import { parse, widgetInputs, type Syntax } from '../../shared/widgets/widgetParser.ts'
import type { Bot } from '../../shared/types.ts'

// Change only an existing numeric turn on a registered, static status call.
// Leave narration, examples in non-JSX fences, and previous messages alone.
function corrected(jsx: string, turn: number) {
  try {
    const { props } = widgetInputs(jsx)
    const data = props.get('data')
    const attrs: Syntax[] = parse(jsx, true).openingElement.attributes
    const edits: { start: number; end: number; text: string }[] = []
    for (const attr of attrs) {
      const key = attr.name.name
      const node = attr.value?.expression ?? attr.value
      if (!node) continue
      if (key === 'turn' && typeof props.get('turn') === 'number') {
        edits.push({ start: attr.value.start, end: attr.value.end, text: '{' + turn + '}' })
      }
      if (
        key !== 'data' ||
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data) ||
        typeof data.turn !== 'number' ||
        data.turn === turn
      )
        continue
      if (node.type === 'ObjectExpression') {
        const field = node.properties.findLast((p: Syntax) => (p.key.name ?? p.key.value) === 'turn')
        if (field) edits.push({ start: field.value.start, end: field.value.end, text: String(turn) })
      } else if (typeof node.value === 'string') {
        const json = JSON.stringify({ ...data, turn })
          .replaceAll('&', '\\u0026')
          .replaceAll("'", '\\u0027')
          .replaceAll('<', '\\u003c')
        edits.push({ start: attr.value.start, end: attr.value.end, text: "'" + json + "'" })
      }
    }
    let result = jsx
    for (const e of edits.reverse()) result = result.slice(0, e.start) + e.text + result.slice(e.end)
    widgetInputs(result)
    return result
  } catch {
    return jsx
  }
}
export function setStatusTurn(bot: Bot, answer: string, turn?: number) {
  const name = bot.stateWidget?.name ?? 'Status'
  if (!turn || !answer.includes('<' + name) || !bot.components.some((c) => c.name === name)) return answer
  let fence = '',
    jsx = false,
    start = 0
  const parts: string[] = []
  while (start < answer.length) {
    const end = answer.indexOf('\n', start)
    const line = answer.slice(start, end === -1 ? answer.length : end + 1)
    const marker = /^ {0,3}(`{3,}|~{3,})(.*)/.exec(line)
    if (marker) {
      if (!fence) {
        fence = marker[1]
        jsx = marker[2].trim().toLowerCase() === 'jsx'
      } else if (marker[1].startsWith(fence) && !marker[2].trim()) fence = ''
    }
    if ((!fence || jsx) && line.trimStart().startsWith('<' + name)) {
      const block = matchWidget(answer.slice(start))
      if (block && block.name === name && block.raw.includes(block.jsx)) {
        parts.push(block.raw.replace(block.jsx, () => corrected(block.jsx, turn)))
        start += block.raw.length
        continue
      }
    }
    parts.push(line)
    start += line.length
  }
  return parts.join('')
}
