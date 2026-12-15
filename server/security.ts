import { randomBytes, randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import express, { type Request, type Response, type ErrorRequestHandler } from 'express'
import { z } from 'zod'
import type { SecurityStatus, UsageEntry } from '../securityTypes.ts'
import { createApp } from './app.ts'
import { forStorage } from './connections.ts'
import {
  atomicFile,
  defaults,
  lease,
  newProfile,
  readProfile,
  securityRequest,
  unprotect,
  verifyPassword,
} from './protection.ts'
import {
  attachStorage,
  convertStorage,
  freshMemory,
  hasLegacy,
  loadStorage,
  storedKeys,
  updateCredentials,
  type Storage,
} from './secureStore.ts'

const random = () => randomBytes(32).toString('base64url')
const code = z.string().max(256)
function displayError(error: unknown) {
  if (error instanceof z.ZodError) return '보안 설정을 다시 확인하세요.'
  if (error instanceof Error && /^[가-힣]/.test(error.message)) return error.message
  return '보안 설정을 적용하지 못했습니다. 저장 공간과 다른 Echo 실행 여부를 확인하세요.'
}

export function createSecureApp(root: string, clock: () => number = Date.now) {
  if (
    typeof DatabaseSync.prototype.serialize !== 'function' ||
    typeof DatabaseSync.prototype.deserialize !== 'function'
  )
    throw Error('데이터 보호 기능이 있는 Node.js 24.16.0 이상을 사용하세요.')
  const guard = lease(root)
  const app = express()
  app.disable('x-powered-by')
  let profile: ReturnType<typeof readProfile>
  try {
    profile = readProfile(root)
  } catch (e) {
    guard.close()
    throw e
  }
  let active: Storage | undefined
  let runtime: ReturnType<typeof createApp> | undefined
  const entries: UsageEntry[] = []
  const tickets = new Map<string, number>()
  const sessions = new Map<string, boolean>()
  let lastActive = clock()
  let blockedUntil = 0
  let failed = 0
  let locked = profile?.mode === 'password'
  let hasPlainFiles = false
  let closed = false
  const requests = new Set<Response>()
  const busy = () => !!runtime?.jobs.busy || !!requests.size
  function disconnect() {
    runtime?.resetApprovals()
    runtime?.jobs.disconnect()
    runtime = undefined
  }
  function dispose() {
    disconnect()
    if (active) {
      active.store.settings = forStorage(active.store.settings)
      active.store.db.close()
      active.key?.fill(0)
      active = undefined
    }
  }
  function activate(next: Storage) {
    let opened: ReturnType<typeof createApp>
    try {
      opened = createApp(next.folder, {
        store: next.store,
        mediaKey: next.profile.encryptData ? next.key : undefined,
        usage: (entry) => {
          if (!locked) {
            entries.unshift(entry)
            if (entries.length > 100) entries.pop()
          }
        },
      })
    } catch (error) {
      next.store.db.close()
      next.key?.fill(0)
      throw error
    }
    hasPlainFiles = hasLegacy(root, next.profile)
    active = next
    profile = next.profile
    runtime = opened
    locked = false
    lastActive = clock()
  }
  function lockNow() {
    if (profile?.mode !== 'password' || locked) return
    locked = true
    for (const id of sessions.keys()) sessions.set(id, false)
    runtime?.jobs.disconnect()
    runtime?.resetApprovals()
    entries.length = 0
    if (!busy()) dispose()
  }
  function tick() {
    if (!locked && profile?.idleMinutes && clock() - lastActive >= profile.idleMinutes * 60_000) lockNow()
    if (locked && active && !busy()) dispose()
  }
  const timer = setInterval(tick, 1000)
  timer.unref()

  function createTicket() {
    if (closed) throw Error('서버가 종료되었습니다.')
    const ticket = random()
    for (const [id, expires] of tickets) if (expires <= clock()) tickets.delete(id)
    if (tickets.size >= 8) tickets.delete(tickets.keys().next().value!)
    tickets.set(ticket, clock() + 300000)
    return ticket
  }
  function cookie(req: Request) {
    return 'echo_session_' + req.socket.localPort
  }
  function session(req: Request) {
    const prefix = cookie(req) + '='
    return (
      req
        .get('cookie')
        ?.split(';')
        .map((x) => x.trim())
        .find((x) => x.startsWith(prefix))
        ?.slice(prefix.length) ?? ''
    )
  }
  function issue(req: Request, res: Response, authorized: boolean) {
    sessions.delete(session(req))
    if (sessions.size >= 16) sessions.delete(sessions.keys().next().value!)
    const id = random()
    sessions.set(id, authorized)
    res.cookie(cookie(req), id, { httpOnly: true, sameSite: 'strict', path: '/' })
    return id
  }
  function status(id: string): SecurityStatus {
    const known = sessions.has(id)
    const state = !known ? 'ticket' : !profile ? 'setup' : locked || !sessions.get(id) ? 'locked' : 'ready'
    const p = (known && profile) || defaults
    return {
      state,
      windows: process.platform === 'win32',
      mode: p.mode,
      rememberKeys: p.rememberKeys,
      encryptData: p.encryptData,
      idleMinutes: p.idleMinutes,
      lockOnWindows: p.lockOnWindows,
      hasData:
        known &&
        (!!profile ||
          existsSync(join(root, 'echo.sqlite')) ||
          existsSync(join(root, 'initial-library.json'))),
      hasLegacy: state === 'ready' && hasPlainFiles,
      storedKeys: state === 'ready' && active && p.rememberKeys ? storedKeys(active.store.settings) : 0,
    }
  }

  function authenticate<T>(fn: () => T) {
    if (clock() < blockedUntil) throw Error('잠시 기다렸다가 비밀번호를 다시 입력하세요.')
    try {
      const result = fn()
      failed = 0
      return result
    } catch (e) {
      if (++failed >= 3) blockedUntil = clock() + Math.min(60000, 1000 * 2 ** Math.min(6, failed - 3))
      throw e
    }
  }

  function configure(body: unknown) {
    if (busy()) throw Error('진행 중인 작업이 끝나면 보안 설정을 변경하세요.')
    const input = securityRequest.parse(body)
    if (profile?.mode === 'password') {
      authenticate(() => verifyPassword(profile!, active!.key!, input.currentPassword ?? ''))
      if (input.mode === 'password' && !input.password) input.password = input.currentPassword
    }
    const protect = input.mode === 'password' || (input.mode === 'windows' && input.encryptData)
    const move = protect !== !!profile?.encryptData || (protect && profile?.mode !== input.mode)
    const folder = move ? 'store-' + randomUUID() : (profile?.folder ?? '.')
    const target = newProfile(input, folder, input.mode === profile?.mode ? active?.key : undefined)
    let current = active
    let next: Storage
    try {
      if (!current) {
        if (
          protect &&
          !existsSync(join(root, 'echo.sqlite')) &&
          !existsSync(join(root, 'initial-library.json'))
        ) {
          current = freshMemory(root, defaults)
        } else current = loadStorage(root, defaults)
      }
      if (move) next = convertStorage(root, current, target.profile, target.key)
      else {
        next = { ...current, ...target }
        const settings = current.store.settings
        // When turning off persistence, retain the live session until it ends.
        if (
          current.profile.rememberKeys !== target.profile.rememberKeys ||
          current.profile.mode !== target.profile.mode
        ) {
          updateCredentials(next, settings)
        }
        try {
          atomicFile(join(root, 'security.json'), JSON.stringify(target.profile))
        } catch (error) {
          updateCredentials(current, settings)
          throw error
        }
        attachStorage(next)
      }
    } catch (error) {
      target.key?.fill(0)
      if (current && !active) current.store.db.close()
      throw error
    }
    disconnect()
    current.key?.fill(0)
    active = undefined
    profile = next.profile
    locked = profile.mode === 'password'
    tickets.clear()
    sessions.clear()
    activate(next)
  }

  app.use((req, res, next) => {
    const host = req.get('host')
    const origin = req.get('origin')
    if (
      !['localhost', '127.0.0.1'].some(
        (h) => host === h + ':' + req.socket.localPort || (req.socket.localPort === 80 && host === h),
      ) ||
      (origin && origin !== 'http://' + host) ||
      (req.get('sec-fetch-site') === 'cross-site' &&
        !['/openrouter/callback', '/openrouter/result'].includes(req.path))
    ) {
      return res.status(403).json({ error: '로컬 앱에서만 접근할 수 있습니다.' })
    }
    res.set({
      'Referrer-Policy': 'no-referrer',
      'X-Frame-Options': 'DENY',
      'X-Content-Type-Options': 'nosniff',
      'Cross-Origin-Resource-Policy': 'same-origin',
    })
    if (/^\/(api|uploads|images|openrouter)(\/|$)/i.test(req.path)) res.set('Cache-Control', 'no-store')
    tick()
    next()
  })
  const api = express.Router()
  api.use(express.json({ limit: '8kb' }))
  api.get('/status', (req, res) => res.json(status(session(req))))
  api.post('/session', (req, res) => {
    const ticket = req.body?.ticket
    const expires = tickets.get(ticket)
    tickets.delete(ticket)
    if (!expires || expires <= clock())
      return res
        .status(401)
        .json({ error: '실행 링크가 만료되었습니다. 실행 창에서 브라우저를 다시 여세요.' })
    if (profile && !active && profile.mode !== 'password') {
      const key = unprotect(profile)
      try {
        activate(loadStorage(root, profile, key))
      } catch (e) {
        key?.fill(0)
        throw e
      }
    }
    const ready = profile?.mode !== 'password' || (!locked && !!sessions.get(session(req)))
    res.json(status(issue(req, res, ready)))
  })
  api.use((req, res, next) => {
    if (!sessions.has(session(req)))
      return res.status(401).json({ error: '실행 창에서 브라우저를 다시 여세요.' })
    if (req.method !== 'GET' && !req.is('application/json')) return res.sendStatus(415)
    next()
  })
  api.post('/setup', (req, res) => {
    if (profile) return res.status(409).json({ error: '보안 설정이 이미 있습니다.' })
    configure(req.body)
    res.json(status(issue(req, res, true)))
  })
  api.post('/unlock', (req, res) => {
    if (profile?.mode !== 'password') throw Error('잠금 상태를 확인하세요.')
    const password = code.parse(req.body.password)
    const key = authenticate(() => unprotect(profile!, password))!
    if (active) key.fill(0)
    else {
      try {
        activate(loadStorage(root, profile, key))
      } catch (e) {
        key.fill(0)
        throw e
      }
    }
    lastActive = clock()
    locked = false
    res.json(status(issue(req, res, true)))
  })
  api.post('/activity', (req, res) => {
    const view = status(session(req))
    if (view.state === 'ready') lastActive = clock()
    res.json(view)
  })
  api.use((req, res, next) => {
    if (status(session(req)).state !== 'ready') return res.status(423).json({ error: '잠금을 해제하세요.' })
    next()
  })
  api.post('/lock', (req, res) => {
    lockNow()
    res.json(status(session(req)))
  })
  api.post('/configure', (req, res) => {
    configure(req.body)
    res.json(status(issue(req, res, true)))
  })
  api.post('/forget', (req, res) => {
    if (busy()) throw Error('진행 중인 작업이 끝나면 인증 정보를 지울 수 있습니다.')
    runtime!.resetApprovals()
    updateCredentials(active!, forStorage(active!.store.settings))
    res.json(status(session(req)))
  })
  api.get('/usage', (_, res) => res.json({ entries }))
  api.use((_, res) => res.sendStatus(404))
  const handler: ErrorRequestHandler = (error, _req, res, _next) => {
    res.status(400).json({ error: displayError(error) })
  }
  api.use(handler)
  app.use('/api/security', api)
  app.use((req, res, next) => {
    if (!/^\/(api|uploads|images|openrouter)(\/|$)/i.test(req.path)) return next()
    const callback = req.method === 'GET' && ['/openrouter/callback', '/openrouter/result'].includes(req.path)
    const id = session(req)
    if (!callback && !sessions.has(id))
      return res.status(401).json({ error: '실행 창에서 브라우저를 다시 여세요.' })
    if (!runtime || locked || (!callback && !sessions.get(id)))
      return res.status(423).json({ error: '잠금을 해제하세요.' })
    if (req.path !== '/api/jobs/events') {
      requests.add(res)
      const release = () => requests.delete(res)
      res.once('close', release)
      res.once('finish', release)
    }
    runtime.app(req, res, next)
  })
  return {
    app,
    createTicket,
    busy,
    lock: () => {
      if (profile?.lockOnWindows) lockNow()
    },
    close: () => {
      if (closed) return
      closed = true
      clearInterval(timer)
      sessions.clear()
      tickets.clear()
      dispose()
      guard.close()
    },
  }
}
