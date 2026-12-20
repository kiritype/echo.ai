import fontkit from '@pdf-lib/fontkit'
import { PageSizes, PDFDocument, rgb, type PDFImage } from 'pdf-lib'
import type { Book, BookImage } from './book.ts'
import { lineWidth, pdfText, type Rasterize } from './pdfText.ts'

const [width, height] = PageSizes.A5
const margin = 36
const measure = width - 2 * margin
const bottom = 46
const body = 10.8
const leading = 18
const ink = rgb(0.15, 0.14, 0.18)
const secondary = rgb(0.4, 0.38, 0.45)
const rule = rgb(0.84, 0.82, 0.87)
const accent = {
  opening: rgb(0.62, 0.33, 0.18),
  user: rgb(0.09, 0.42, 0.41),
  assistant: rgb(0.4, 0.27, 0.56),
}
type Progress = (current: number, total: number) => void

export async function renderPdf(book: Book, signal: AbortSignal, progress: Progress): Promise<Blob> {
  signal.throwIfAborted()
  // Keep the full TTF out of the initial app. Inline it in a lazy JS chunk
  // so every host can serve it without a font route or a data: fetch.
  const font = await import('pretendard/dist/public/static/alternative/Pretendard-Regular.ttf?inline')
  return buildPdf(book, signal, progress, font.default)
}

export async function buildPdf(
  book: Book,
  signal: AbortSignal,
  progress: Progress,
  fontData: string | Uint8Array,
  rasterize?: Rasterize,
): Promise<Blob> {
  signal.throwIfAborted()
  const doc = await PDFDocument.create()
  doc.registerFontkit(fontkit)
  doc.setTitle(book.title)
  doc.setSubject(book.work)
  doc.setCreator('Echo AI')
  doc.setLanguage('ko-KR')
  // Fontkit's subsetter drops composite outlines from this TTF in Poppler.
  const font = await doc.embedFont(fontData)
  const text = pdfText(doc, font)
  const images = new Map<Uint8Array, PDFImage>()
  let lastYield = performance.now()
  async function checkpoint() {
    signal.throwIfAborted()
    if (performance.now() - lastYield >= 16) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      lastYield = performance.now()
    }
  }

  let page = doc.addPage(PageSizes.A5)
  let y = height - margin
  function ensure(space: number) {
    if (y - space >= bottom) return
    page = doc.addPage(PageSizes.A5)
    y = height - margin
  }

  async function paragraph(value: string, size = body, lineHeight = leading, color = ink) {
    for (const line of text.lines(value, size, measure)) {
      await checkpoint()
      if (line.length) {
        ensure(lineHeight)
        text.draw(page, line, margin, y - size, size, color)
      }
      y -= lineHeight
    }
  }

  // Allow the first illustration under a speaker to shrink a little to
  // keep the two together. Taller pictures always fit on a single page.
  function imageHeight(image: BookImage) {
    return Math.min(image.height, (image.height * measure) / image.width, height - margin - bottom - 32)
  }
  async function illustration(image: BookImage) {
    const { bytes, mime } = image
    let embedded = images.get(bytes)
    if (!embedded) {
      const data = bytes.byteOffset ? new Uint8Array(bytes) : bytes
      embedded = await (mime === 'image/jpeg' ? doc.embedJpg(data) : doc.embedPng(data))
      images.set(bytes, embedded)
    }
    const ideal = imageHeight(image)
    ensure(ideal * 0.7)
    const h = Math.min(ideal, y - bottom)
    const w = (h * image.width) / image.height
    page.drawImage(embedded, { x: (width - w) / 2, y: y - h, width: w, height: h })
    y -= h + 8
  }

  const date = new Date(book.updated).toLocaleDateString('ko-KR', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
  const count = book.messages.length
  await paragraph(book.work, 10, 18, accent.assistant)
  await paragraph(book.title, 21, 28)
  y -= 5
  await paragraph(date + '   ·   메시지 ' + count + '개', 9, 16, secondary)
  y -= 8
  page.drawLine({ start: { x: margin, y }, end: { x: width - margin, y }, color: rule, thickness: 0.7 })
  page.drawLine({
    start: { x: margin, y },
    end: { x: margin + 28, y },
    color: accent.assistant,
    thickness: 2,
  })
  y -= 20

  if (!count) await paragraph('저장된 메시지가 없습니다.')
  for (const [index, { role, label, parts }] of book.messages.entries()) {
    await checkpoint()
    const first = parts[0]
    const image = first?.kind === 'image' && book.images.get(first.key)
    const keep = image ? imageHeight(image) * 0.7 : leading * 2
    const labels = [...text.lines(label, 9.5, measure - 12)]
    ensure(labels.length * 14 + 5 + keep)
    for (const [i, line] of labels.entries()) {
      ensure(14)
      if (!i) page.drawCircle({ x: margin + 2.5, y: y - 5.5, size: 2.5, color: accent[role] })
      text.draw(page, line, margin + 12, y - 9.5, 9.5, accent[role])
      y -= 14
    }
    y -= 5
    for (const part of parts) {
      await checkpoint()
      if (part.kind === 'text') {
        await paragraph(part.text)
        y -= 4
      } else {
        const picture = book.images.get(part.key)
        if (picture) await illustration(picture)
        else {
          const alt = part.alt.trim()
          await paragraph('[이미지 누락' + (alt ? ' · ' + alt : '') + ']', 9.5, 16, secondary)
          y -= 4
        }
      }
    }
    y -= 12
    progress(index + 1, count)
  }

  const pages = doc.getPages()
  const [brand] = text.lines('Echo AI', 8, measure)
  for (const [i, current] of pages.entries()) {
    await checkpoint()
    current.drawLine({
      start: { x: margin, y: 35 },
      end: { x: width - margin, y: 35 },
      color: rule,
      thickness: 0.45,
    })
    const [number] = text.lines(i + 1 + '  /  ' + pages.length, 8, measure)
    text.draw(current, brand, margin, 19, 8, secondary)
    text.draw(current, number, width - margin - lineWidth(number, 8), 19, 8, secondary)
  }
  await text.finish(checkpoint, rasterize)
  await checkpoint()
  const bytes = await doc.save()
  signal.throwIfAborted()
  return new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' })
}
