import { strToU8, Zip, ZipDeflate, ZipPassThrough } from 'fflate'
import type { Book, BookMessage } from './book.ts'

const mime = 'application/epub+zip'
const declaration = '<?xml version="1.0" encoding="UTF-8"?>'
const container = `${declaration}
<container xmlns="urn:oasis:names:tc:opendocument:xmlns:container" version="1.0">
  <rootfiles><rootfile full-path="EPUB/book.opf" media-type="application/oebps-package+xml"/></rootfiles>
</container>`

// Respect the reader's font size, foreground colour and day/night theme.
const styles = `
body { margin: 0 5%; line-height: 1.8; word-break: keep-all; overflow-wrap: break-word; }
h1, h2, .kicker, .byline { font-family: sans-serif; line-height: 1.45; }
h1, h2 { page-break-after: avoid; break-after: avoid; }
h1 { font-size: 1.45em; margin: 1.6em 0 1.5em; }
h2 { font-size: 0.95em; margin: 0 0 0.55em; }
header { margin: 12% 0 2.4em; padding: 1.8em 0; border-top: 0.2em solid #81709d; border-bottom: 1px solid #aaa2b8; }
header h1 { font-size: 2em; margin: 0.5em 0; }
.kicker, .byline { font-size: 0.85em; margin: 0; }
.turn { font-weight: normal; font-size: 0.85em; margin-left: 0.8em; }
nav ol { list-style: none; padding: 0; margin: 0; }
nav a { display: block; padding: 0.45em 0; text-decoration: none; color: inherit; }
article { margin: 0 0 2em; }
.user { border-left: 0.18em solid #81709d; padding-left: 1em; }
p { margin: 0.6em 0; text-indent: 0; orphans: 2; widows: 2; }
article p { white-space: pre-wrap; }
figure { margin: 1.4em auto; page-break-inside: avoid; break-inside: avoid; }
img { display: block; margin: auto; width: auto; height: auto; max-width: 100%; max-height: 80vh; }
.missing { font-size: 0.85em; text-align: center; }
`

function xml(value: string) {
  // XML 1.0 cannot represent isolated UTF-16 surrogates or most control characters.
  return value
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '\ufffd')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')
}

function page(title: string, body: string) {
  return `${declaration}
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="ko" lang="ko">
<head><title>${xml(title)}</title><link rel="stylesheet" type="text/css" href="book.css"/></head>
<body>${body}</body>
</html>`
}

type Chapter = { id: string; title: string }
type Illustration = { id: string; path: string; mime: string }

function contents(book: Book, chapters: Chapter[]) {
  const links = chapters.map(({ id, title }) => `<li><a href="${id}.xhtml">${xml(title)}</a></li>`)
  const date = new Date(book.updated).toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
  return page(
    book.title,
    `
<header>
  <p class="kicker">${xml(book.work)}</p>
  <h1>${xml(book.title)}</h1>
  <p class="byline">${date} · 메시지 ${book.messages.length}개</p>
</header>
<nav epub:type="toc" id="toc"><h2>목차</h2><ol>${links.join('\n')}</ol></nav>`,
  )
}

function packageDocument(book: Book, chapters: Chapter[], images: Illustration[]) {
  const entries = chapters.map(
    ({ id }) => `<item id="${id}" href="${id}.xhtml" media-type="application/xhtml+xml"/>`,
  )
  for (const { id, path, mime } of images)
    entries.push(`<item id="${id}" href="${path}" media-type="${mime}"/>`)
  return `${declaration}
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="uid" xml:lang="ko">
<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
  <dc:identifier id="uid">urn:uuid:${crypto.randomUUID()}</dc:identifier>
  <dc:title>${xml(book.title)}</dc:title>
  <dc:language>ko</dc:language>
  <meta property="dcterms:modified">${new Date(book.updated).toISOString().slice(0, 19)}Z</meta>
</metadata>
<manifest>
  <item id="toc" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
  <item id="css" href="book.css" media-type="text/css"/>
  ${entries.join('\n  ')}
</manifest>
<spine>
  <itemref idref="toc"/>
  ${chapters.map(({ id }) => `<itemref idref="${id}"/>`).join('\n  ')}
</spine>
</package>`
}

// Split at turn boundaries so a reader need not lay out the whole conversation on opening.
function* sections(messages: BookMessage[]) {
  if (!messages.length) yield { title: '대화', first: 0, start: 0, end: 0 }
  let turn = 0
  let start = 0
  while (start < messages.length) {
    if (messages[start].role === 'opening') {
      yield { title: '첫 장면', first: 0, start, end: start + 1 }
      start++
      continue
    }
    const first = turn + 1
    let length = 0
    let end = start
    do {
      if (messages[end].role === 'user' || end === start) turn++
      for (const part of messages[end].parts)
        length += part.kind === 'text' ? part.text.length : part.alt.length + 100
      end++
    } while (
      end < messages.length &&
      messages[end].role !== 'opening' &&
      (messages[end].role === 'assistant' || (turn - first + 1 < 20 && length < 60000))
    )
    const title = first === turn ? `${first}턴` : `${first}–${turn}턴`
    yield { title, first, start, end }
    start = end
  }
}

export async function renderEpub(
  book: Book,
  signal: AbortSignal,
  progress: (current: number, total: number) => void,
): Promise<Blob> {
  signal.throwIfAborted()
  const chunks: BlobPart[] = []
  const zip = new Zip((error, bytes) => {
    if (error) throw error
    // Avoid one extra contiguous copy of every illustration at finalization.
    chunks.push(bytes.length >= 65536 ? new Blob([bytes]) : bytes)
  })
  function write(name: string, data: string | Uint8Array) {
    const file = typeof data === 'string' ? new ZipDeflate(name, { level: 4 }) : new ZipPassThrough(name)
    zip.add(file)
    file.push(typeof data === 'string' ? strToU8(data) : data, true)
  }
  // OCF requires this exact ASCII identifier first, uncompressed and without ZIP extra fields.
  write('mimetype', strToU8(mime))
  write('META-INF/container.xml', container)
  write('EPUB/book.css', styles)

  const chapters: Chapter[] = []
  const images = new Map<Uint8Array, Illustration>()
  let lastYield = performance.now()
  for (const { title, first, start, end } of sections(book.messages)) {
    let turn = first
    const id = 'section-' + (chapters.length + 1)
    chapters.push({ id, title })
    const body = [`<h1>${title}</h1>`]
    if (start === end) body.push('<p>저장된 메시지가 없습니다.</p>')
    for (let i = start; i < end; i++) {
      const { role, label, parts } = book.messages[i]
      body.push(role === 'user' ? '<article class="user">' : '<article>')
      const number = role === 'user' ? `<span class="turn">${turn++}턴</span>` : ''
      if (role !== 'opening' || label !== title) body.push(`<h2>${xml(label)}${number}</h2>`)
      for (const part of parts) {
        signal.throwIfAborted()
        if (performance.now() - lastYield >= 16) {
          await new Promise<void>((resolve) => setTimeout(resolve, 0))
          signal.throwIfAborted()
          lastYield = performance.now()
        }
        if (part.kind === 'text') {
          const text = xml(part.text).replace(/\r\n?/g, '\n')
          body.push(`<p>${text.replaceAll('\n\n', '</p><p>').replaceAll('\n', '<br/>')}</p>`)
          continue
        }
        const image = book.images.get(part.key)
        const alt = xml(part.alt.trim())
        if (!image) {
          body.push(`<p class="missing">[이미지 누락${alt ? ' · ' + alt : ''}]</p>`)
          continue
        }
        let asset = images.get(image.bytes)
        if (!asset) {
          const key = 'img-' + (images.size + 1)
          const path = 'images/' + key + (image.mime === 'image/png' ? '.png' : '.jpg')
          asset = { id: key, path, mime: image.mime }
          images.set(image.bytes, asset)
          write('EPUB/' + path, image.bytes)
        }
        body.push(`<figure><img src="${asset.path}" alt="${alt || '삽화'}"/></figure>`)
      }
      body.push('</article>')
      progress(i + 1, book.messages.length)
      signal.throwIfAborted()
    }
    write(`EPUB/${id}.xhtml`, page(title, body.join('\n')))
  }
  write('EPUB/nav.xhtml', contents(book, chapters))
  write('EPUB/book.opf', packageDocument(book, chapters, [...images.values()]))
  zip.end()
  signal.throwIfAborted()
  return new Blob(chunks, { type: mime })
}
