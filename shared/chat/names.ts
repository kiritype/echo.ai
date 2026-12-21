export type Names = {
  title?: string
  userName?: string
  self?: string
  length?: number
}
export type NameRange = [start: number, end: number]

// Walk prose in source order. Protect code examples, tag attributes, JSX
// invocations, image instructions and addresses before looking for names.
const pattern = [
  /^ {0,3}(?<fence>`{3,}|~{3,})[^\r\n]*/,
  /^(?: {4}|\t)[^\r\n]*/,
  /(?<ticks>`+)/,
  /<!--[\s\S]*?(?:-->|(?![\s\S]))/,
  /<(?<tag>[a-z][\w:-]*)(?=[\s/>=])(?:[^<>"']|"[^"]*"|'[^']*')*>/,
  /(?:!\[[^\]\r\n]*)?\]\((?:[^()\r\n]|\([^()\r\n]*\))*\)/,
  /^ {0,3}\[[^\]\r\n]+\]:[ \t]*\S+/,
  /(?:\/\/|asset:|mailto:|\/(?:images|uploads|art)\/|www\.)[^\s<>"']+/,
  /\{\{img::(?:[^{}\r\n]|\{\{[^{}\r\n]*\}\})*\}\}/,
]
  .map((rule) => rule.source)
  .join('|')

export function* protectedRanges(text: string): Generator<{ start: number; end: number }> {
  const tokens = new RegExp(pattern, 'gim')
  let match
  while ((match = tokens.exec(text))) {
    const { fence, ticks, tag } = match.groups!
    if (fence) {
      const close = new RegExp('^ {0,3}' + fence[0] + '{' + fence.length + ',}[ \\t]*$', 'gm')
      close.lastIndex = tokens.lastIndex
      tokens.lastIndex = close.exec(text) ? close.lastIndex : text.length
    } else if (ticks) {
      const close = new RegExp('(?<!`)`{' + ticks.length + '}(?!`)', 'g')
      close.lastIndex = tokens.lastIndex
      tokens.lastIndex = close.exec(text) ? close.lastIndex : text.length
    } else if (tag && /^(?:pre|code|kbd|samp|style|script)$/i.test(tag)) {
      const close = new RegExp('</' + tag + '\\s*>', 'gi')
      close.lastIndex = tokens.lastIndex
      tokens.lastIndex = close.exec(text) ? close.lastIndex : text.length
    }
    yield { start: match.index, end: tokens.lastIndex }
  }
}

// Expand prose once. Inserted values are data, even when a name contains another
// placeholder. An editor without a room or a work can leave that name unresolved.
export function renderNames(text: string, names: Names, positions?: NameRange[]) {
  if (!text.includes('{{')) return text
  const values: Record<string, string | undefined> = {
    user: names.userName,
    char: names.title,
    self: names.self,
    length: names.length?.toString(),
  }
  const ranges = protectedRanges(text)
  let range = ranges.next().value
  let offset = 0
  return text.replace(/\{\{(user|char|self|length)\}\}/gi, (raw, key: string, index: number) => {
    while (range && index >= range.end) range = ranges.next().value
    if (range && index >= range.start) return raw
    const value = values[key.toLowerCase()]
    if (value === undefined) return raw
    if (positions) {
      positions.push([index + offset, index + offset + value.length])
      offset += value.length - raw.length
    }
    return value
  })
}

// Parse markup with inert slots, then put literal names back only into text.
// First greetings have already been expanded. Their offsets refer to the saved
// text, so changing either the work or the persona cannot reinterpret a name.
export function maskNames(text: string, names: Names, saved?: NameRange[]) {
  const ranges = saved ?? []
  const expanded = saved ? text : renderNames(text, names, ranges)
  if (!ranges.length) return { source: text, restore: (value: string) => value }
  let prefix = 'EchoName'
  for (let i = 1; text.includes('{{' + prefix); i++) prefix = 'EchoName' + i + 'X'
  const slot = new RegExp('\\{\\{' + prefix + '(\\d+)\\}\\}', 'g')
  const literals: string[] = []
  let source = ''
  let cursor = 0
  for (const [start, end] of ranges) {
    source += expanded.slice(cursor, start) + '{{' + prefix + literals.length + '}}'
    literals.push(expanded.slice(start, end))
    cursor = end
  }
  function restore(value: string, escape?: (name: string) => string) {
    return value.replace(slot, (raw, index) => {
      const name = literals[index]
      return name === undefined ? raw : escape ? escape(name) : name
    })
  }
  return { source: source + expanded.slice(cursor), restore }
}
