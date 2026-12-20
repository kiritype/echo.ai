import { argon2Sync, randomBytes, timingSafeEqual } from 'node:crypto'
import {
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  lstatSync,
  readdirSync,
  mkdirSync,
} from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { join } from 'node:path'
import { z } from 'zod'
import { seal, openBox } from './cryptoBox.ts'
import { protectWindows, unprotectWindows } from './windowsProtection.ts'
import type { SecurityConfig } from '../../shared/securityTypes.ts'

// One owner per folder, even with two servers on different ports. This file
// contains no app data. SQLite releases the lease on process exit.
export function lease(root: string) {
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const guard = new DatabaseSync(join(root, '.echo-lock'))
  try {
    guard.exec('BEGIN EXCLUSIVE')
  } catch {
    guard.close()
    throw Error('같은 폴더의 Echo 서버가 이미 실행 중입니다.')
  }
  return guard
}

const securityFields = z.object({
  mode: z.enum(['password', 'windows', 'session']),
  encryptData: z.boolean().default(false),
  rememberKeys: z.boolean().default(false),
  idleMinutes: z.union([z.literal(0), z.literal(5), z.literal(15), z.literal(30), z.literal(60)]).default(0),
  lockOnWindows: z.boolean().default(false),
})
export const securityRequest = securityFields
  .extend({
    password: z.string().max(256).optional(),
    currentPassword: z.string().max(256).optional(),
  })
  .strict()
const profileSchema = securityFields
  .extend({
    version: z.literal(1),
    folder: z.union([z.literal('.'), z.string().regex(/^store-[a-f0-9-]{36}$/)]),
    salt: z.string().optional(),
    wrapped: z.string().optional(),
  })
  .strict()
export type Profile = z.infer<typeof profileSchema>
export const defaults: Profile = {
  version: 1,
  folder: '.',
  mode: 'session',
  rememberKeys: false,
  encryptData: false,
  lockOnWindows: false,
  idleMinutes: 0,
}
export function safeFile(path: string) {
  const stat = lstatSync(path)
  if (!stat.isFile() || stat.nlink !== 1) throw Error('데이터 폴더의 연결 파일을 확인하세요.')
  return readFileSync(path)
}

export function atomicFile(path: string, bytes: Uint8Array | string) {
  const temp = path + '.' + randomBytes(12).toString('hex') + '.tmp'
  try {
    writeFileSync(temp, bytes, { mode: 0o600, flag: 'wx', flush: true })
    renameSync(temp, path)
  } catch (e) {
    rmSync(temp, { force: true })
    throw e
  }
}

export function readProfile(root: string): Profile | null {
  const path = join(root, 'security.json')
  if (!existsSync(path)) {
    // Interrupted first conversion keeps the original root authoritative. Never
    // treat a missing profile for a previously activated store as a fresh start.
    const marker = join(root, '.echo-setup')
    const pending = existsSync(marker) ? safeFile(marker).toString() : ''
    if (readdirSync(root).some((entry) => /^store-[a-f0-9-]{36}$/.test(entry) && entry !== pending))
      throw Error('보안 설정 파일이 없습니다. 데이터 폴더 전체를 복원하세요.')
    return null
  }
  try {
    const profile = profileSchema.parse(JSON.parse(safeFile(path).toString()))
    if (profile.mode === 'session' && (profile.wrapped || profile.encryptData || profile.rememberKeys))
      throw Error()
    if (profile.mode !== 'session' && !profile.wrapped) throw Error()
    if (profile.mode === 'password' && (!profile.encryptData || !profile.salt)) throw Error()
    const folder = join(root, profile.folder)
    if (
      !lstatSync(folder).isDirectory() ||
      !existsSync(join(folder, profile.encryptData ? 'echo.sqlite.enc' : 'echo.sqlite'))
    )
      throw Error()
    return profile
  } catch {
    throw Error('저장된 보안 설정이나 데이터 파일이 손상됐습니다. 원본 폴더를 확인하세요.')
  }
}

function wrappingKey(password: string, salt: string) {
  const secret = Buffer.from(password)
  try {
    return Buffer.from(
      argon2Sync('argon2id', {
        message: secret,
        nonce: Buffer.from(salt, 'base64'),
        parallelism: 1,
        memory: 65536,
        passes: 3,
        tagLength: 32,
      }),
    )
  } finally {
    secret.fill(0)
  }
}
function scope(p: Profile) {
  return JSON.stringify([
    p.version,
    p.folder,
    p.mode,
    p.rememberKeys,
    p.encryptData,
    p.idleMinutes,
    p.lockOnWindows,
  ])
}
export function unprotect(p: Profile, password = ''): Buffer | undefined {
  if (p.mode === 'session') return
  const box = Buffer.from(p.wrapped!, 'base64')
  if (p.mode === 'windows') {
    const data = unprotectWindows(box)
    try {
      if (data.length < 32 || data.subarray(32).toString() !== scope(p))
        throw Error('Windows 보안 설정을 확인하세요.')
      return Buffer.from(data.subarray(0, 32))
    } finally {
      data.fill(0)
    }
  }
  const kek = wrappingKey(password, p.salt!)
  try {
    const key = openBox(kek, box, scope(p))
    if (key.length !== 32) throw Error()
    return key
  } catch {
    throw Error('비밀번호가 맞지 않거나 설정 파일이 손상되었습니다.')
  } finally {
    kek.fill(0)
  }
}
export function verifyPassword(p: Profile, key: Buffer, password: string) {
  const check = unprotect(p, password)
  try {
    if (!check || !timingSafeEqual(key, check)) throw Error('현재 비밀번호를 확인하세요.')
  } finally {
    check?.fill(0)
  }
}

export function newProfile(input: SecurityConfig, folder: string, previous?: Buffer) {
  const opts = securityFields.parse(input)
  if (opts.mode === 'windows' && process.platform !== 'win32')
    throw Error('Windows에서만 사용할 수 있는 보호 방식입니다.')
  if (opts.mode === 'password' && (!input.password || input.password.trim().length < 10))
    throw Error('비밀번호를 앞뒤 공백 없이 10자 이상 입력하세요.')
  const p: Profile = { version: 1, ...opts, folder }
  if (p.mode !== 'password') {
    p.idleMinutes = 0
    p.lockOnWindows = false
  }
  if (p.mode === 'session')
    return { profile: { ...p, encryptData: false, rememberKeys: false }, key: undefined }
  const key = previous ? Buffer.from(previous) : randomBytes(32)
  if (p.mode === 'windows') {
    const data = Buffer.concat([key, Buffer.from(scope(p))])
    try {
      p.wrapped = protectWindows(data).toString('base64')
    } finally {
      data.fill(0)
    }
  } else {
    p.encryptData = true
    p.salt = randomBytes(16).toString('base64')
    const kek = wrappingKey(input.password!, p.salt)
    try {
      p.wrapped = seal(kek, key, scope(p)).toString('base64')
    } finally {
      kek.fill(0)
    }
  }
  const roundtrip = unprotect(p, input.password)
  try {
    if (!roundtrip || !timingSafeEqual(key, roundtrip)) throw Error('보안 설정을 검증하지 못했습니다.')
  } finally {
    roundtrip?.fill(0)
  }
  return { profile: p, key }
}
