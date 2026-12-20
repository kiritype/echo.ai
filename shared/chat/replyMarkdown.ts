import { Marked, type Token } from 'marked'
import { matchWidget, widgetSources } from '../widgets/widgetCall.ts'
import { isImageKey } from '../works/imageKeys.ts'

export function richBlocks(
  content: string,
  components: { name: string }[],
  onImage?: (href: string) => string,
) {
  // Markdown must not introduce paragraphs or image slots inside an HTML document.
  const output: { html?: string; jsx?: string }[] = []
  if (/^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(content) && /<\/html>\s*$/i.test(content)) {
    output.push({ html: content })
    return output
  }
  const names = new Set(components.map((c) => c.name))
  // Recognize a registered invocation before Markdown consumes it and the
  // following lines as a raw HTML block. Let the lexer handle code fences.
  const markdown = new Marked({
    gfm: true,
    breaks: true,
    // Only Markdown image tokens participate. Do not turn arbitrary HTML,
    // code examples or JSX props into requests to third-party hosts.
    renderer: {
      image(token) {
        if (onImage && /^https:\/\//i.test(token.href)) token.href = onImage(token.href)
        return false
      },
    },
    extensions: [
      {
        name: 'packImage',
        level: 'inline',
        start: (src) => src.indexOf('<img="'),
        tokenizer(src) {
          if (this.lexer.state.inRawBlock) return
          const match = /^<img="([^"\r\n]{3,200})">/.exec(src)
          if (!match || !isImageKey(match[1])) return
          const [raw, text] = match
          return {
            type: 'image',
            raw,
            text,
            href: 'asset:pack/' + text,
            tokens: [{ type: 'text', raw: text, text }],
          }
        },
      },
      {
        name: 'galleryImage',
        level: 'inline',
        start: (src) => src.indexOf('{{img::'),
        tokenizer(src) {
          if (this.lexer.state.inRawBlock) return
          const match = /^\{\{img::([가-힣\w-]{1,100})\}\}/u.exec(src)
          if (match) {
            const [raw, text] = match
            return {
              type: 'image',
              raw,
              text,
              href: 'asset:' + text,
              tokens: [{ type: 'text', raw: text, text }],
            }
          }
        },
      },
      {
        name: 'widget',
        level: 'block',
        tokenizer(src) {
          const match = matchWidget(src)
          if (match && names.has(match.name)) {
            return {
              type: 'code',
              lang: 'jsx',
              raw: match.raw,
              text: match.jsx,
            }
          }
        },
      },
    ],
  })
  const pending: Token[] = []
  function flush() {
    if (pending.length) output.push({ html: markdown.parser(pending.splice(0)) })
  }
  for (const token of markdown.lexer(content)) {
    const lang = token.type === 'code' && token.lang?.trim().toLowerCase()
    if (
      token.type === 'code' &&
      (lang === 'jsx' || lang === 'html') &&
      (token.raw.trimStart().startsWith('<') || /\n *(?:```+|~~~+)\s*$/.test(token.raw))
    ) {
      flush()
      if (lang === 'html') output.push({ html: token.text })
      else for (const jsx of widgetSources(token.text, names)) output.push({ jsx })
    } else if (token.type === 'paragraph' && token.tokens && names.size) {
      // A line following prose without a blank separator stays in that
      // paragraph. Only split on actual line breaks, never inside code spans.
      const inline: Token[] = token.tokens
      let start = 0
      for (let i = 0; i < inline.length; i++) {
        const item = inline[i]
        if (
          (item.type !== 'html' && item.type !== 'text') ||
          (i && inline[i - 1].type !== 'br') ||
          (inline[i + 1] && inline[i + 1].type !== 'br')
        )
          continue
        const match = matchWidget(item.raw)
        if (!match || match.raw !== item.raw || !names.has(match.name)) continue
        if (i > start + 1) pending.push({ ...token, tokens: inline.slice(start, i - 1) })
        flush()
        output.push({ jsx: match.jsx })
        start = i + 2
      }
      if (start < inline.length) pending.push({ ...token, tokens: inline.slice(start) })
    } else {
      pending.push(token)
    }
  }
  flush()
  return output
}
