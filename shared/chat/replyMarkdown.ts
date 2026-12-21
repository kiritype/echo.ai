import { Marked, type Token } from 'marked'
import { matchWidget, widgetSources } from '../widgets/widgetCall.ts'
import { isImageKey } from '../works/imageKeys.ts'
import { angleLabel, speakerMatcher } from './speakerLine.ts'
import { maskNames, type NameRange } from './names.ts'

// Parse the original message first. A persona name such as **Mina** or <img>
// is text, never Markdown, a speaker delimiter, a widget or an extra image.
export function displayBlocks(
  content: string,
  work: { title: string; components: { name: string }[] },
  userName?: string,
  onImage?: (href: string) => string,
  speakerFormat?: string,
  openingNames?: NameRange[],
) {
  if (!openingNames && (userName === undefined || !content.includes('{{')))
    return richBlocks(content, work.components, onImage, speakerFormat)
  const { source, restore } = maskNames(content, { title: work.title, userName }, openingNames)
  const parts = richBlocks(source, work.components, onImage, speakerFormat)
  const escape = (text: string) => text.replace(/[&<>"']/g, (ch) => '&#' + ch.charCodeAt(0) + ';')
  for (const part of parts) {
    if (part.html) part.html = restore(part.html, escape)
    if (part.speaker) part.speaker = restore(part.speaker)
  }
  return parts
}

export function richBlocks(
  content: string,
  components: { name: string }[],
  onImage?: (href: string) => string,
  speakerFormat?: string,
) {
  // Markdown must not introduce paragraphs or image slots inside an HTML document.
  const output: { html?: string; jsx?: string; speaker?: string }[] = []
  if (/^\s*(?:<!doctype\s+html\b[^>]*>\s*)?<html\b/i.test(content) && /<\/html>\s*$/i.test(content)) {
    output.push({ html: content })
    return output
  }
  const names = new Set(components.map((c) => c.name))
  const speech = speakerMatcher(speakerFormat)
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
        name: 'angleLabel',
        level: 'inline',
        start: (src) => src.indexOf('<<'),
        tokenizer(src) {
          if (this.lexer.state.inRawBlock) return
          const raw = angleLabel.exec(src)?.[0]
          if (raw) return { type: 'text', raw, text: raw }
        },
      },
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
    } else if (token.type === 'paragraph' && token.tokens && (names.size || speech)) {
      // A line following prose without a blank separator stays in that
      // paragraph. Only split on actual line breaks, never inside code spans.
      const inline: Token[] = token.tokens
      let start = 0
      let line = 0
      let htmlDepth = 0
      for (let i = 0; i <= inline.length; i++) {
        if (i < inline.length && inline[i].type !== 'br') {
          // Inline HTML can wrap multiple lines in the same paragraph.
          // Keep its opening tag, contents and closing tag in a single block.
          if (speech && inline[i].type === 'html') {
            const tag = inline[i].raw
            if (tag.startsWith('</')) htmlDepth = Math.max(0, htmlDepth - 1)
            else if (
              /^<[a-z]/i.test(tag) &&
              !tag.endsWith('/>') &&
              !/^<(?:area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i.test(tag)
            )
              htmlDepth++
          }
          continue
        }
        const from = line
        line = i + 1
        const item = inline[from]
        const match =
          names.size && i === from + 1 && (item.type === 'html' || item.type === 'text')
            ? matchWidget(item.raw)
            : undefined
        const jsx = match && match.raw === item.raw && names.has(match.name) ? match.jsx : undefined
        const bubble = !jsx && !htmlDepth && speech?.(inline.slice(from, i))
        if (!jsx && !bubble) continue
        if (from > start + 1) pending.push({ ...token, tokens: inline.slice(start, from - 1) })
        flush()
        if (bubble) {
          output.push({
            speaker: bubble.speaker,
            html: markdown.parser([{ ...token, tokens: bubble.body }]),
          })
        } else output.push({ jsx })
        start = line
      }
      if (start < inline.length) pending.push({ ...token, tokens: inline.slice(start) })
    } else {
      pending.push(token)
    }
  }
  flush()
  return output
}
