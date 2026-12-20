import { matchWidget } from '../../shared/widgets/widgetCall.ts'

// Model-independent input estimate. The caller reserves generation tokens separately.
export const tokens = (text: string) => Math.ceil(Buffer.byteLength(text) / 3)

// Generated UI state isn't evidence about the people in the conversation.
export function narrative(text: string, widgets?: string[]) {
  const lines: string[] = []
  let fence: { marker: string; start: number; jsx: boolean } | undefined
  let rest = text.replace(/\r\n?/g, '\n')
  while (rest) {
    if (!fence) {
      const widget = matchWidget(rest)
      if (widget) {
        widgets?.push(widget.raw.trim())
        rest = rest.slice(widget.raw.length)
        continue
      }
    }
    const end = rest.indexOf('\n')
    const line = end < 0 ? rest : rest.slice(0, end)
    rest = end < 0 ? '' : rest.slice(end + 1)
    const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line)
    if (fence) {
      // Only a matching closer turns the buffered lines into a rendered widget.
      if (match && match[1].startsWith(fence.marker) && !match[2].trim()) {
        const { start, jsx } = fence
        fence = undefined
        if (jsx) {
          widgets?.push(
            lines
              .slice(start + 1)
              .join('\n')
              .trim(),
          )
          lines.length = start
          continue
        }
      }
    } else if (match) {
      fence = {
        marker: match[1],
        start: lines.length,
        jsx: match[2].trim().toLowerCase() === 'jsx',
      }
    }
    lines.push(line)
  }
  return lines.join('\n').trim()
}
