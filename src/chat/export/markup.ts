import { sanitizedMarkup } from '../../shared/ui/RichText.tsx'

export type MarkupPart = { text: string } | { src: string; alt: string }

// A template keeps even raw HTML image URLs inert before sanitization. Never
// insert its contents into the live document or read resolved .src properties.
export function readMarkup(html: string): MarkupPart[] {
  const template = document.createElement('template')
  template.innerHTML = html
  for (const el of template.content.querySelectorAll('style,script,title')) el.remove()
  // The chat sanitizer keeps button text but removes the surrounding tag.
  for (const button of template.content.querySelectorAll('button')) {
    if (button.previousElementSibling?.localName === 'button') button.before(' · ')
  }
  const fragment = sanitizedMarkup(template.content)
  const result: MarkupPart[] = []
  const numbers = new Map<Element, number>()
  let body = ''
  function flush() {
    if (body.trim()) result.push({ text: body.trim() })
    body = ''
  }
  function line() {
    if (body && !body.endsWith('\n')) body += '\n'
  }
  function visit(node: Node, pre = false) {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? ''
      // Marked inserts a formatting newline after <br> and between block tags.
      if (pre) body += text
      else if (!text.includes('\n') || text.trim())
        body += text.replace(/^\n/, '').replace(/[ \t\r\n]+/g, ' ')
      return
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return
    const el = node as Element
    const tag = el.localName
    if (tag === 'img') {
      flush()
      result.push({
        src: el.getAttribute('src') ?? '',
        alt: el.getAttribute('alt') ?? '',
      })
      return
    }
    if (tag === 'br') {
      body += '\n'
      return
    }
    if (tag === 'hr') {
      line()
      body += '───\n'
      return
    }
    const block =
      /^(p|h[1-6]|div|li|tr|blockquote|details|summary|pre|ul|ol|table|article|aside|header|footer|main|nav|section|figure|figcaption|dl|dt|dd|caption|address)$/.test(
        tag,
      )
    if (block && !(tag === 'p' && el.parentElement?.localName === 'li' && !el.previousElementSibling)) line()
    if (tag === 'li') {
      const list = el.parentElement
      if (list?.localName === 'ol') {
        const n = numbers.get(list) ?? (list as HTMLOListElement).start
        body += n + '. '
        numbers.set(list, n + 1)
      } else body += '• '
    }
    if ((tag === 'td' || tag === 'th') && el.previousElementSibling) body += ' · '
    if ((tag === 'progress' || tag === 'meter') && !el.textContent && el.hasAttribute('value')) {
      body += el.getAttribute('value')
      if (el.hasAttribute('max')) body += ' / ' + el.getAttribute('max')
    }
    for (const child of el.childNodes) visit(child, pre || tag === 'pre')
    if (block) line()
    if (tag === 'p' && body) body += '\n'
  }
  for (const node of fragment.childNodes) visit(node)
  flush()
  return result
}
