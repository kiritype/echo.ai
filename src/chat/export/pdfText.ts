import { t } from '../../i18n/index.ts'
import {
  degrees,
  drawText,
  PDFHexString,
  PDFName,
  type Color,
  type PDFDocument,
  type PDFFont,
  type PDFPage,
  type PDFRef,
} from 'pdf-lib'

type Face = { name: PDFName; ref: PDFRef }
type Glyph = { value: string; width: number; code: string; face: Face }
type Symbols = Face & { glyphs: Glyph[] }
export type Rasterize = (value: string) => string | Uint8Array

// Pretendard includes modern Hangul but lacks most Hanja and emoji. Only
// these extra glyphs use the system's local rasterizer. A Type 3 font keeps
// their original Unicode sequences searchable and reuses each image.
function symbolPng(value: string) {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 104
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error(t('chat.pdfSymbolError'))
  ctx.font = '82px "Apple Color Emoji", "Segoe UI Emoji", "Noto Color Emoji", sans-serif'
  ctx.fillStyle = '#27252e'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(value, 52, 50, 100)
  return canvas.toDataURL('image/png')
}

async function embedSymbols(
  doc: PDFDocument,
  face: Symbols,
  rasterize: Rasterize,
  checkpoint: () => Promise<void>,
) {
  const { context } = doc
  const images: Record<string, PDFRef> = {}
  const shapes: Record<string, PDFRef> = {}
  const mapping: string[] = []
  for (const { value, code } of face.glyphs) {
    await checkpoint()
    const key = 'g' + code
    images[key] = (await doc.embedPng(rasterize(value))).ref
    shapes[key] = context.register(context.flateStream('1100 0 d0 1100 0 0 1100 0 -190 cm /' + key + ' Do'))
    // ToUnicode destinations are UTF-16BE without a byte order mark.
    mapping.push('<' + code + '> <' + PDFHexString.fromText(value).asString().slice(4) + '>')
  }
  const cmap = [
    '/CIDInit /ProcSet findresource begin 12 dict begin begincmap',
    '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def',
    '/CMapName /EchoSymbols def /CMapType 2 def',
    '1 begincodespacerange <00> <FF> endcodespacerange',
    mapping.length + ' beginbfchar',
    ...mapping,
    'endbfchar',
    'endcmap CMapName currentdict /CMap defineresource pop end end',
  ].join('\n')
  context.assign(
    face.ref,
    context.obj({
      Type: 'Font',
      Subtype: 'Type3',
      FontBBox: [0, -190, 1100, 910],
      FontMatrix: [0.001, 0, 0, 0.001, 0, 0],
      FirstChar: 1,
      LastChar: mapping.length,
      Widths: mapping.map(() => 1100),
      Resources: { XObject: images },
      CharProcs: shapes,
      Encoding: { Type: 'Encoding', Differences: [1, ...Object.keys(shapes)] },
      ToUnicode: context.register(context.flateStream(cmap)),
    }),
  )
}

const segmenter = new Intl.Segmenter('ko', { granularity: 'grapheme' })
function* characters(value: string) {
  if (!/[\p{M}\u200d\u{10000}-\u{10ffff}]/u.test(value)) {
    yield* value
    return
  }
  for (const part of segmenter.segment(value)) yield part.segment
}

export function lineWidth(line: Glyph[], size: number) {
  return line.reduce((sum, glyph) => sum + glyph.width, 0) * size
}

export function pdfText(doc: PDFDocument, font: PDFFont) {
  const normal = { name: PDFName.of('Pretendard'), ref: font.ref }
  const supported = new Set(font.getCharacterSet())
  const cache = new Map<string, Glyph>()
  const symbols: Symbols[] = []
  function glyph(value: string): Glyph {
    const existing = cache.get(value)
    if (existing) return existing
    let result: Glyph
    if (value.length === 1 && supported.has(value.charCodeAt(0))) {
      result = {
        value,
        face: normal,
        width: font.widthOfTextAtSize(value, 1),
        code: font.encodeText(value).asString(),
      }
    } else {
      let face = symbols.at(-1)
      if (!face || face.glyphs.length === 100) {
        face = { name: PDFName.of('Symbols' + symbols.length), ref: doc.context.nextRef(), glyphs: [] }
        symbols.push(face)
      }
      const code = (face.glyphs.length + 1).toString(16).padStart(2, '0')
      result = { value, face, code, width: 1.1 }
      face.glyphs.push(result)
    }
    cache.set(value, result)
    return result
  }

  // Prefer a nearby word boundary. Long Korean phrases, URLs and code still
  // break safely at grapheme boundaries, keeping closing punctuation attached.
  function* lines(text: string, size: number, width: number) {
    const limit = width / size
    const source = text
      .normalize('NFC')
      .replace(/\r\n?|[\u2028\u2029]/g, '\n')
      .replaceAll('\t', '    ')
    for (const paragraph of source.split('\n')) {
      let line: Glyph[] = []
      let used = 0
      let space = 0
      for (const value of characters(paragraph)) {
        if (value.charCodeAt(0) < 32) continue
        const next = glyph(value)
        if (used + next.width > limit && line.length) {
          let count = space || line.length
          if (!space && count > 1 && /^[.,!?:;。，！？、…’”」』)\]}]/.test(value)) count--
          yield line.splice(0, count)
          used = lineWidth(line, 1)
          space = 0
          if (!line.length && value === ' ') continue
        }
        line.push(next)
        used += next.width
        if (value === ' ' && used > limit * 0.7) space = line.length
      }
      if (line.length || !paragraph) yield line
    }
  }

  function draw(page: PDFPage, line: Glyph[], x: number, y: number, size: number, color: Color) {
    for (let start = 0; start < line.length;) {
      const face = line[start].face
      let code = ''
      let width = 0
      while (start < line.length && line[start].face === face) {
        code += line[start].code
        width += line[start++].width
      }
      page.node.setFontDictionary(face.name, face.ref)
      page.pushOperators(
        ...drawText(PDFHexString.of(code), {
          font: face.name,
          x,
          y,
          size,
          color,
          rotate: degrees(0),
          xSkew: degrees(0),
          ySkew: degrees(0),
        }),
      )
      x += width * size
    }
  }

  async function finish(checkpoint: () => Promise<void>, rasterize: Rasterize = symbolPng) {
    for (const face of symbols) await embedSymbols(doc, face, rasterize, checkpoint)
  }
  return { lines, draw, finish }
}
