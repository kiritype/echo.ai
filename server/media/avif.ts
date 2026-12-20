import type { Metadata, Sharp } from 'sharp'

// AVIF may advertise its brand as a compatible brand, e.g. after a mif1 major brand.
// Check top-level box lengths before keeping bytes that never pass through an encoder.
export function avifKind(data: Buffer) {
  if (data.length < 16 || data.toString('latin1', 4, 8) !== 'ftyp') return
  let still = false
  let sequence = false
  for (let start = 0; start < data.length; ) {
    if (data.length - start < 8) return
    const size = data.readUInt32BE(start)
    const header = size === 1 ? 16 : 8
    if (data.length - start < header) return
    const length = size === 1 ? Number(data.readBigUInt64BE(start + 8)) : size || data.length - start
    if (length < header || length > data.length - start) return
    if (!start) {
      if (length < header + 8 || length % 4) return
      for (let pos = header; pos < length; pos += 4) {
        if (pos === header + 4) continue // minor version
        const brand = data.toString('latin1', pos, pos + 4)
        if (brand === 'avif') still = true
        if (brand === 'avis') sequence = true
      }
      if (!still && !sequence) return
    } else if (data.toString('latin1', start + 4, start + 8) === 'moov') {
      // libheif may expose only the poster frame of a timed image sequence.
      sequence = true
    }
    start += length
  }
  return sequence ? 'sequence' : 'still'
}

export function checkStillAvif(data: Buffer, info: Metadata) {
  if (
    info.format !== 'heif' ||
    info.compression !== 'av1' ||
    (info.pages ?? 1) !== 1 ||
    avifKind(data) !== 'still'
  )
    throw Error('유효한 정적 AVIF 이미지가 필요합니다.')
}

// Metadata alone can succeed even if the encoded pixels are corrupt.
export async function decodePixels(image: Sharp) {
  await image.resize(1, 1, { fit: 'fill' }).raw().toBuffer()
}
