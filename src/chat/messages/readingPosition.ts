type Anchor = { node: Element | Range; top: number }

function caretAt(article: HTMLElement, x: number, y: number) {
  const caret = document.caretPositionFromPoint?.(x, y)
  // Textarea offsets are character indices, not child-node offsets for Range.
  if (caret && (caret.offsetNode.nodeType !== Node.TEXT_NODE || !article.contains(caret.offsetNode))) return
  const range = caret ? document.createRange() : document.caretRangeFromPoint?.(x, y)
  if (caret && range) {
    range.setStart(caret.offsetNode, caret.offset)
    range.collapse(true)
  }
  if (range?.startContainer.nodeType === Node.TEXT_NODE && article.contains(range.startContainer))
    return range
}

// Anchor the visible line, not just the article. An image or widget above that
// line can grow even when the beginning of the article hasn't moved.
export function captureLine(log: HTMLElement): Anchor | undefined {
  const viewport = log.getBoundingClientRect()
  const y = viewport.top + Math.min(100, viewport.height / 3)
  for (const article of log.querySelectorAll<HTMLElement>('article.turn')) {
    const rect = article.getBoundingClientRect()
    if (rect.bottom <= y) continue
    const node = caretAt(article, rect.left + rect.width / 3, y) ?? article
    return { node, top: node.getBoundingClientRect().top - viewport.top }
  }
}

export function restoreLine(log: HTMLElement, anchor?: Anchor) {
  if (!anchor) return
  const { node, top } = anchor
  if (!log.contains(node instanceof Range ? node.startContainer : node)) return
  const rect = node.getBoundingClientRect()
  if (rect.height) log.scrollTop += rect.top - log.getBoundingClientRect().top - top
}

export function editPosition(pos: number, content: string, point?: { left: number; top: number }) {
  const article = document.getElementById('turn-' + pos)
  const log = article?.closest('.scroll')
  if (!article || !log) return 0
  const rect = article.getBoundingClientRect()
  const viewport = log.getBoundingClientRect()
  const y = point?.top ?? (Math.max(viewport.top, rect.top) + Math.min(viewport.bottom, rect.bottom)) / 2
  const guess = Math.round(content.length * Math.max(0, Math.min(1, (y - rect.top) / rect.height)))
  const range = caretAt(article, point?.left ?? rect.left + rect.width / 3, y)
  if (!range) return guess
  const text = range.startContainer.textContent ?? ''
  const offset = range.startOffset
  const from = Math.max(0, offset - 24)
  const fragment = text.slice(from, offset + 24)
  if (!fragment.trim()) return guess
  let best: number | undefined
  for (let i = content.indexOf(fragment); i !== -1; i = content.indexOf(fragment, i + 1)) {
    const at = i + offset - from
    if (best === undefined || Math.abs(at - guess) < Math.abs(best - guess)) best = at
  }
  return best ?? guess
}

export type EditLocation = { pos: number; content: string; offset: number }

export function returnToEdit(log: HTMLElement, { pos, content, offset }: EditLocation) {
  const article = log.querySelector<HTMLElement>('#turn-' + pos)
  if (!article) return
  const rect = article.getBoundingClientRect()
  const ratio = offset / Math.max(1, content.length)
  const guess = rect.top + rect.height * ratio
  let found: number | undefined
  // Ignore formatting delimiters and fall back to the relative position for
  // content rendered as an image, HTML document or interactive widget.
  const fragment = content
    .slice(Math.max(0, offset - 24), offset + 24)
    .split(/[\n*_`<>]/)
    .map((part) => part.trim())
    .sort((a, b) => b.length - a.length)[0]
  if (fragment.length >= 2) {
    for (const block of article.querySelectorAll('.echo-rich-markup')) {
      const walker = document.createTreeWalker(block, NodeFilter.SHOW_TEXT)
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const text = node.textContent ?? ''
        for (let i = text.indexOf(fragment); i !== -1; i = text.indexOf(fragment, i + 1)) {
          const range = document.createRange()
          range.setStart(node, i)
          range.collapse(true)
          const line = range.getBoundingClientRect()
          if (line.height && (found === undefined || Math.abs(line.top - guess) < Math.abs(found - guess)))
            found = line.top
        }
      }
    }
  }
  log.scrollTop += (found ?? guess) - log.getBoundingClientRect().top - log.clientHeight / 2
}
