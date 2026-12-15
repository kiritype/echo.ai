import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const header = Buffer.from('ECB1')
export const BOX_OVERHEAD = 32

// Version, random 96-bit nonce, 128-bit tag, ciphertext. Bind every object to its purpose.
export function seal(key: Buffer, plain: Uint8Array, context: string): Buffer {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  cipher.setAAD(Buffer.from('echo/v1/' + context))
  const content = cipher.update(plain)
  const end = cipher.final()
  return Buffer.concat([header, nonce, cipher.getAuthTag(), content, end])
}

export function openBox(key: Buffer, encrypted: Uint8Array, context: string): Buffer {
  const input = Buffer.from(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength)
  if (input.length < BOX_OVERHEAD || !input.subarray(0, 4).equals(header))
    throw Error('암호화 파일 형식이 올바르지 않습니다.')
  const cipher = createDecipheriv('aes-256-gcm', key, input.subarray(4, 16))
  cipher.setAAD(Buffer.from('echo/v1/' + context))
  cipher.setAuthTag(input.subarray(16, BOX_OVERHEAD))
  const plain = cipher.update(input.subarray(BOX_OVERHEAD))
  try {
    cipher.final()
    return plain
  } catch {
    plain.fill(0)
    throw Error('잠금을 해제하지 못했습니다. 비밀번호 또는 파일 상태를 확인하세요.')
  }
}
