import { appearanceTagLimit } from '../../../labs/illustrations/appearance.ts'

// A weighted group such as (silver hair, green eyes:1.2) is one editable tag.
// Keep escapes in the actual prompt, including escaped commas and brackets.
export function splitAppearance(value: string, editing = false) {
  const tags = new Map<string, string>()
  const group: string[] = []
  let start = 0
  function append(end: number) {
    const tag = value
      .slice(start, end)
      .replace(/[\r\n]+/g, ' ')
      .trim()
    const key = tag.toLowerCase()
    if (tag && !tags.has(key)) tags.set(key, tag)
    start = end + 1
  }
  for (let i = 0; i < value.length; i++) {
    const ch = value[i]
    if (ch === '\\') i++
    else if (ch === '(') group.push(')')
    else if (ch === '[') group.push(']')
    else if (ch === group.at(-1)) group.pop()
    else if (!group.length && /[,，;\r\n]/.test(ch)) append(i)
  }
  const pending = editing ? value.slice(start) : ''
  if (!editing) append(value.length)
  return { tags: [...tags.values()], pending }
}

export function appearanceText(value: string) {
  return splitAppearance(value).tags.join(', ')
}

export function appearanceError(value: string) {
  const text = appearanceText(value)
  if (!text || !/[\p{L}\p{N}]/u.test(text)) return '외형 태그를 하나 이상 입력하세요.'
  if (text.length > appearanceTagLimit) return '외형 태그를 ' + appearanceTagLimit + '자 이내로 줄여 주세요.'
  if (/[<>{}\p{Cc}]|https?:\/\//iu.test(text)) return '주소와 코드를 제외하고 외형 태그만 입력하세요.'
  return ''
}
