import { maskNames, protectedRanges, type NameRange, type Names } from './names.ts'

// Remove only the code block or image instruction. Keep prose after its closing delimiter.
function withoutBlocks(text: string) {
  if (!/`{3}|~{3}|\{\{img::/i.test(text)) return text
  let cursor = 0
  let result = ''
  for (const { start, end } of protectedRanges(text)) {
    if (!/^ {0,3}(?:`{3}|~{3}|\{\{img::)/i.test(text.slice(start, end))) continue
    result += text.slice(cursor, start) + ' '
    cursor = end
  }
  return result + text.slice(cursor)
}

// Strip markup before taking a prefix. A long image URL must not consume the preview.
export const preview = (s: string) =>
  withoutBlocks(s)
    .replace(/!\[[^\]\n]*\]\((?:[^()\n]|\([^()\n]*\))*\)|<[^<>]*>|[*#|_]/gi, '')
    .replace(/\[([^\]\n]*)\]\((?:[^()\n]|\([^()\n]*\))*\)/g, '$1')
    .replace(/https?:\/\/[^\s<>]+/gi, '')
    .replace(/\s+/g, ' ')
    .trim()

export function lastPreview(text: string, names: Names = {}, openingNames?: NameRange[]) {
  const { source, restore } = maskNames(text, names, openingNames)
  return restore(preview(source))
    .slice(0, 160)
    .replace(/[\uD800-\uDBFF]$/, '')
}
