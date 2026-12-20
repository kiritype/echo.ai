import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { lstatSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { openBox, seal } from './cryptoBox.ts'
import { atomicFile, safeFile } from './protection.ts'

export const remoteAuthFile = 'remote-auth.enc'
const context = 'remote-auth/v1'
const period = 30_000
const seedBytes = 20
type Otp = { secret: Buffer; lastStep: number }

// The 160-bit seed encodes to exactly 32 Base32 characters without padding.
function base32(secret: Buffer) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let output = ''
  let bits = 0
  let value = 0
  for (const byte of secret) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      bits -= 5
      output += alphabet[(value >>> bits) & 31]
    }
  }
  return output
}

// RFC 6238 with Google Authenticator's default SHA-1, six digits and 30-second steps.
export function totp(secret: Buffer, timeMs: number) {
  const counter = Buffer.alloc(8)
  counter.writeBigUInt64BE(BigInt(Math.floor(timeMs / period)))
  const digest = createHmac('sha1', secret).update(counter).digest()
  const value = digest.readUInt32BE(digest[19] & 15) & 0x7fffffff
  return String(value % 1_000_000).padStart(6, '0')
}

function matchStep(secret: Buffer, code: unknown, now: number) {
  if (typeof code !== 'string' || !/^\d{6}$/.test(code)) return -1
  const supplied = Buffer.from(code)
  const current = Math.floor(now / period)
  let matched = -1
  for (let step = Math.max(0, current - 1); step <= current + 1; step++) {
    const expected = Buffer.from(totp(secret, step * period))
    if (timingSafeEqual(supplied, expected)) matched = step
  }
  return matched
}

// The profile key belongs to Storage. Only the QR response to the local enrollment
// request includes the seed. Keep it in a wipeable buffer otherwise.
export function createRemoteAuth(root: string, clock: () => number) {
  const path = join(root, remoteAuthFile)
  let key: Buffer | undefined
  let otp: Otp | undefined
  let autoStart = false
  let authError: string | undefined
  let pending: { secret: Buffer; expiresAt: number; attempts: number } | undefined

  function cancel() {
    pending?.secret.fill(0)
    pending = undefined
  }
  function expire() {
    if (pending && clock() >= pending.expiresAt) cancel()
  }
  function clear() {
    cancel()
    otp?.secret.fill(0)
    otp = key = authError = undefined
    autoStart = false
  }
  function protectionKey() {
    if (authError) throw Error(authError)
    if (!key) throw Error('개인 PC 또는 비밀번호 보호를 먼저 설정하세요.')
    return key
  }

  // Encrypted v1 layout: auto-start byte, optionally a uint64 step and the raw seed.
  function load(profileKey: Buffer | undefined) {
    clear()
    key = profileKey
    try {
      if (!lstatSync(path, { throwIfNoEntry: false })) return
      const plain = openBox(protectionKey(), safeFile(path), context)
      try {
        if (plain.length === 1 && plain[0] === 1) {
          autoStart = true
          return
        }
        if (plain.length !== 9 + seedBytes || plain[0] > 1) throw Error()
        const lastStep = Number(plain.readBigUInt64BE(1))
        if (!Number.isSafeInteger(lastStep)) throw Error()
        otp = { secret: Buffer.from(plain.subarray(9)), lastStep }
        autoStart = plain[0] === 1
      } finally {
        plain.fill(0)
      }
    } catch {
      authError = '외부 접속 설정을 읽을 수 없습니다. 백업에서 복원하거나 설정을 초기화하세요.'
    }
  }
  function save(start: boolean, next?: Otp) {
    const activeKey = protectionKey()
    if (!start && !next) {
      rmSync(path, { force: true })
    } else {
      const plain = Buffer.alloc(next ? 9 + seedBytes : 1)
      try {
        plain[0] = Number(start)
        if (next) {
          plain.writeBigUInt64BE(BigInt(next.lastStep), 1)
          next.secret.copy(plain, 9)
        }
        atomicFile(path, seal(activeKey, plain, context))
      } catch {
        throw Error('외부 접속 설정을 저장하지 못했습니다. 디스크 여유 공간과 폴더 권한을 확인하세요.')
      } finally {
        plain.fill(0)
      }
    }
    if (otp && otp.secret !== next?.secret) otp.secret.fill(0)
    otp = next
    autoStart = start
  }
  function status() {
    return { canProtect: !!key, otpEnabled: !!otp, autoStart, authError }
  }
  function setAutoStart(enabled: boolean) {
    save(enabled, otp)
  }
  function begin() {
    protectionKey()
    if (otp) throw Error('이미 등록된 OTP를 먼저 해제하세요.')
    cancel()
    pending = { secret: randomBytes(seedBytes), expiresAt: clock() + 300_000, attempts: 5 }
    const uri =
      'otpauth://totp/Echo%20AI:Tailscale?secret=' +
      base32(pending.secret) +
      '&issuer=Echo%20AI&algorithm=SHA1&digits=6&period=30'
    return { uri, expiresAt: pending.expiresAt }
  }
  function confirm(code: string) {
    expire()
    if (!pending) throw Error('등록 시간이 지났습니다. 새 QR 코드로 다시 등록하세요.')
    const lastStep = matchStep(pending.secret, code, clock())
    if (lastStep < 0) {
      if (--pending.attempts === 0) {
        cancel()
        throw Error('입력 횟수를 초과했습니다. 새 QR 코드로 다시 등록하세요.')
      }
      throw Error('인증 앱의 6자리 코드와 기기 시간을 확인하세요.')
    }
    save(autoStart, { secret: pending.secret, lastStep })
    pending = undefined
  }
  function verify(code: unknown) {
    if (!otp) return false
    const lastStep = matchStep(otp.secret, code, clock())
    if (lastStep <= otp.lastStep) return false
    // Never authorize a login before the consumed step has reached disk.
    save(autoStart, { secret: otp.secret, lastStep })
    return true
  }
  function disable() {
    cancel()
    if (authError) {
      // Only an explicit local reset can recover an unreadable file.
      rmSync(path, { force: true })
      authError = undefined
    } else save(autoStart)
  }
  return { load, clear, status, begin, confirm, cancel, disable, setAutoStart, verify, expire }
}
