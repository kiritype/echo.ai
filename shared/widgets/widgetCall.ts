export const maxWidgetValues = 1000

// A standalone call may span lines, including a quoted JSON document.
// The actual props are still parsed and validated separately by Acorn.
export const widgetCall = /^ {0,3}<([A-Z]\w*)(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*)?\/>[ \t]*(?:\n|$)/

// A model can close the JSON object and tag but forget the single quote.
// Only recover a lone data prop on one complete line. Keep the stored text intact.
export function matchWidget(src: string) {
  const match = widgetCall.exec(src)
  if (match) return { name: match[1], raw: match[0], jsx: match[0].trim() }
  const missing = /^ {0,3}<([A-Z]\w*)[ \t]+data='([{\[][^'\n]*[}\]])[ \t]*\/>[ \t]*(?:\n|$)/.exec(src)
  if (!missing) return
  const [raw, name, json] = missing
  try {
    JSON.parse(json)
  } catch {
    return
  }
  return { name, raw, jsx: '<' + name + " data='" + json + "' />" }
}

// A JSX fence may contain several calls. If it cannot be split, let the
// literal parser validate the entire block as a single expression.
export function widgetSources(block: string, names: ReadonlySet<string>) {
  let rest = block.trim()
  const calls: string[] = []
  while (rest) {
    const match = matchWidget(rest)
    if (!match || !names.has(match.name)) return [block]
    calls.push(match.jsx)
    rest = rest.slice(match.raw.length).trimStart()
  }
  return calls.length ? calls : [block]
}
