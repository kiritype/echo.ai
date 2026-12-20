import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { inflateSync } from 'node:zlib'
import { PDFArray, PDFDict, PDFDocument, PDFName, PDFRawStream } from 'pdf-lib'
import sharp from 'sharp'
import type { Book, BookMessage } from '../src/chat/export/book.ts'
import { buildPdf, renderPdf } from '../src/chat/export/pdf.ts'

const ttf = readFileSync('node_modules/pretendard/dist/public/static/alternative/Pretendard-Regular.ttf')
const book = (messages: BookMessage[]): Book => ({
  title: '두 번째 달',
  work: '유리 정원',
  updated: Date.parse('2026-03-01T12:34:56.789Z'),
  messages,
  images: new Map(),
})

// Read the actual text operators and Unicode maps in the saved file, including
// the one-byte system glyphs that can represent a whole emoji sequence.
function readText(doc: PDFDocument) {
  const fonts = new Map<string, Map<string, string>>()
  return doc.getPages().map((page) => {
    const resources = page.node.Resources()!.lookup(PDFName.of('Font'), PDFDict)
    for (const name of resources.keys()) {
      if (fonts.has(name.decodeText())) continue
      const dict = resources.lookup(name, PDFDict)
      const stream = dict.lookup(PDFName.of('ToUnicode'))
      assert.ok(stream instanceof PDFRawStream)
      const table = new Map<string, string>()
      const cmap = inflateSync(stream.contents).toString('ascii')
      for (const [, id, hex] of cmap.matchAll(/^<(\w+)> <(\w+)>$/gm))
        table.set(id, Buffer.from(hex, 'hex').swap16().toString('utf16le'))
      fonts.set(name.decodeText(), table)
    }
    const contents = page.node.Contents()
    assert.ok(contents instanceof PDFArray)
    const stream = contents.lookup(0)
    assert.ok(stream instanceof PDFRawStream)
    const ops = inflateSync(stream.contents).toString('ascii')
    let text = ''
    for (const [, font, encoded] of ops.matchAll(/\/(\w+) [\d.]+ Tf\n[^\n]* Tm\n<(\w+)> Tj/g)) {
      const ids = encoded.match(font === 'Pretendard' ? /..../g : /../g)!
      for (const id of ids) {
        const glyph = fonts.get(font)?.get(id)
        assert.ok(glyph, 'missing Unicode mapping for ' + id)
        text += glyph
      }
    }
    return text
  })
}

test('PDF embeds the complete Korean TTF, wraps long runs and keeps Hanja and emoji searchable', async () => {
  const extra = '漢字 👩‍🚀 👩‍🚀'
  const long = '이야기가끝나지않도록'.repeat(135) + 'LongURL'.repeat(100)
  const input = book([
    { role: 'opening', label: '첫 장면', parts: [{ kind: 'text', text: '달빛이 비친다. ' + extra }] },
    { role: 'user', label: '나', parts: [{ kind: 'text', text: long }] },
    { role: 'assistant', label: '답변', parts: [{ kind: 'text', text: '끝.' }] },
  ])
  const png = await sharp({ create: { width: 4, height: 4, channels: 3, background: '#111' } })
    .png()
    .toBuffer()
  const progress: number[] = []
  const symbols: string[] = []
  const blob = await buildPdf(
    input,
    new AbortController().signal,
    (n, total) => {
      assert.equal(total, input.messages.length)
      progress.push(n)
    },
    'data:font/ttf;base64,' + ttf.toString('base64'),
    (glyph) => {
      symbols.push(glyph)
      return png
    },
  )
  assert.equal(blob.type, 'application/pdf')
  assert.deepEqual(progress, [1, 2, 3])
  assert.deepEqual(symbols, ['漢', '字', '👩‍🚀'])
  const doc = await PDFDocument.load(await blob.arrayBuffer())
  assert.equal(doc.getTitle(), input.title)
  assert.equal(doc.getSubject(), input.work)
  const descriptor = doc.context
    .enumerateIndirectObjects()
    .map(([, obj]) => obj)
    .find((obj) => obj instanceof PDFDict && obj.has(PDFName.of('FontFile2')))
  assert.ok(descriptor instanceof PDFDict)
  const file = descriptor.lookup(PDFName.of('FontFile2'))
  assert.ok(file instanceof PDFRawStream)
  // This typeface's composite outlines can disappear when subset by fontkit.
  assert.ok(ttf.equals(inflateSync(file.contents)))
  const pages = readText(doc)
  assert.ok(pages.length >= 2)
  const text = pages
    .map((p, i) => {
      const footer = 'Echo AI' + (i + 1) + '  /  ' + pages.length
      assert.ok(p.endsWith(footer))
      return p.slice(0, -footer.length)
    })
    .join('')
  assert.ok(text.includes('첫 장면달빛이 비친다. ' + extra + '나' + long + '답변끝.'))
})

test('PDF reuses image streams across pages and labels missing illustrations without leaking keys', async () => {
  const input = book([
    {
      role: 'assistant',
      label: '답변',
      parts: [
        { kind: 'image', key: 'wide', alt: '가로' },
        { kind: 'image', key: 'tall', alt: '세로' },
        { kind: 'image', key: 'wide-again', alt: '다시 가로' },
        { kind: 'image', key: 'private-key', alt: '  삽화  ' },
        { kind: 'image', key: 'private-key', alt: '' },
      ],
    },
  ])
  const pixels = sharp({ create: { width: 720, height: 180, channels: 3, background: '#7a5522' } })
  const bytes = await pixels.jpeg().toBuffer()
  const tall = await pixels.rotate(90).png().toBuffer()
  input.images.set('wide', { bytes, width: 720, height: 180, mime: 'image/jpeg' })
  input.images.set('wide-again', { bytes, width: 720, height: 180, mime: 'image/jpeg' })
  input.images.set('tall', { bytes: tall, width: 180, height: 720, mime: 'image/png' })
  const blob = await buildPdf(input, new AbortController().signal, () => {}, ttf)
  const doc = await PDFDocument.load(await blob.arrayBuffer())
  const refs = doc
    .getPages()
    .flatMap((p) => p.node.Resources()!.lookup(PDFName.of('XObject'), PDFDict).values())
  assert.ok(doc.getPageCount() > 1)
  assert.equal(refs.length, 3)
  assert.equal(new Set(refs).size, 2)
  const text = readText(doc).join('')
  assert.match(text, /\[이미지 누락 · 삽화\]\[이미지 누락\]/)
  assert.doesNotMatch(text, /private-key/)
})

test('PDF cancellation works before font loading and between messages', async () => {
  const message: BookMessage = { role: 'user', label: '나', parts: [{ kind: 'text', text: '안녕하세요.' }] }
  const input = book([message, message])
  await assert.rejects(
    renderPdf(input, AbortSignal.abort(), () => {}),
    { name: 'AbortError' },
  )
  const controller = new AbortController()
  const seen: number[] = []
  await assert.rejects(
    buildPdf(
      input,
      controller.signal,
      (n) => {
        seen.push(n)
        controller.abort()
      },
      ttf,
    ),
    { name: 'AbortError' },
  )
  assert.deepEqual(seen, [1])
})
