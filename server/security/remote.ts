import { randomBytes, randomInt } from 'node:crypto'
import { existsSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import { isIP } from 'node:net'
import express, { type Request, type Response, type ErrorRequestHandler } from 'express'
import type { RemoteAction, RemoteAuthRequest, RemoteStatus } from '../../shared/remote.ts'
import type { createRemoteAuth } from './remoteAuth.ts'
import type { SecurityStatus } from '../../shared/securityTypes.ts'
import { isUploadUrl } from '../../shared/works/gallery.ts'
import { isImagePackUrl } from '../../shared/works/imageKeys.ts'
import { resolve } from 'node:path'
import { serveProduction } from '../http/static.ts'
import { runServe, type ServeDriver, type ServeEndpoint } from './tailscale.ts'

type Access = {
  auth: ReturnType<typeof createRemoteAuth>
  clock: () => number
  tick: () => void
  active: () => boolean
  touch: () => void
  bundledManual: boolean
  program: express.RequestHandler
  handle: express.RequestHandler
}
type Session = { ip: string; until: number; responses: Set<Response> }
const lifetime = 12 * 60 * 60 * 1000
const cookie = '__Host-echo_mobile'
const options = {
  secure: true,
  httpOnly: true,
  sameSite: 'strict',
  path: '/',
} as const
const roomRead =
  /^\/api\/rooms\/[0-9a-f-]{36}(?:\/(?:receipts(?:\/memory\/\d+)?|memory-context|history|relations|people(?:\/exclusions)?|answers\/[0-9a-f-]{36}\/versions))?$/
const roomWrite = /^\/api\/rooms\/[0-9a-f-]{36}\/(?:send|stop|context|delete|branch|read)$/
const roomEdit =
  /^\/api\/rooms\/[0-9a-f-]{36}\/(?:prefs|cast|guests|people\/exclusions|memory|summarize|turn-recall|edit|delete-pair|answers\/[0-9a-f-]{36}\/select)$/
const workRead = /^\/api\/bots\/[0-9a-f-]{36}\/(?:history|export)$/
const workWrite = /^\/api\/bots\/[0-9a-f-]{36}\/(?:favorite|delete|rooms|export-check)$/
const media = /^\/api\/(?:widgets\/[a-f0-9]{64}|reply-images\/[0-9a-f-]{36}\/\d+)$/

// Keep launch, credential, OAuth and security routes out of the paired API.
function mobileRoute(method: string, path: string) {
  if (method === 'HEAD') return isImagePackUrl(path)
  if (method === 'GET')
    return (
      roomRead.test(path) ||
      workRead.test(path) ||
      media.test(path) ||
      isUploadUrl(path) ||
      isImagePackUrl(path) ||
      path.startsWith('/images/') ||
      [
        '/api/library',
        '/api/usage',
        '/api/labs/evidence',
        '/api/actors',
        '/api/vault',
        '/api/gallery',
        '/api/jobs',
        '/api/jobs/events',
        '/api/openrouter/credits',
        '/api/security/program',
      ].includes(path)
    )
  return (
    method === 'POST' &&
    (roomWrite.test(path) ||
      roomEdit.test(path) ||
      workWrite.test(path) ||
      [
        '/api/example',
        '/api/transcript-search',
        '/api/bots',
        '/api/actors',
        '/api/vault',
        '/api/gallery',
        '/api/upload',
        '/api/works/import',
        '/api/works/manuscript',
        '/api/settings',
        '/api/models',
        '/api/security/program',
      ].includes(path))
  )
}

function mobileStatus(ready: boolean, bundledManual: boolean, otpEnabled: boolean): SecurityStatus {
  return {
    remote: true,
    otpEnabled,
    bundledManual: ready && bundledManual,
    state: ready ? 'ready' : 'ticket',
    mode: 'session',
    windows: false,
    rememberKeys: false,
    encryptData: false,
    idleMinutes: 0,
    lockOnWindows: false,
    hasData: ready,
    hasLegacy: false,
    storedKeys: 0,
  }
}

function fromServe(req: Request, endpoint: ServeEndpoint) {
  const host = req.get('host')
  const origin = req.get('origin')
  const site = req.get('sec-fetch-site')
  return (
    req.socket.remoteAddress === '127.0.0.1' &&
    'https://' + host === endpoint.origin &&
    req.get('x-forwarded-host') === host &&
    req.get('x-forwarded-proto') === 'https' &&
    !req.get('tailscale-funnel-request') &&
    req.get('tailscale-user-login') === endpoint.login &&
    isIP(req.get('x-forwarded-for') ?? '') !== 0 &&
    (origin === undefined ? req.method === 'GET' : origin === endpoint.origin) &&
    (!site || site === 'same-origin' || site === 'none' || (req.method === 'GET' && req.path === '/'))
  )
}

export function createRemoteAccess(access: Access, driver: ServeDriver = runServe) {
  const { auth } = access
  // Keep a bounded sliding window across listener restarts and address changes.
  const failures: { ip: string; at: number }[] = []
  const mobileView = (ready: boolean) => mobileStatus(ready, access.bundledManual, auth.status().otpEnabled)
  const sessions = new Map<string, Session>()
  const paired = new WeakSet<Request>()
  let listener: Server | undefined
  let controller: AbortController | undefined
  let endpoint: ServeEndpoint | undefined
  let state: RemoteStatus['state'] = 'off'
  let approvalUrl: string | undefined
  let error: string | undefined
  let pairing: { code: string; expiresAt: number; attempts: number } | undefined
  function issueCode() {
    if (auth.status().otpEnabled) throw Error('등록한 Google OTP의 6자리 코드를 사용하세요.')
    pairing = {
      code: randomInt(100_000_000).toString().padStart(8, '0'),
      expiresAt: access.clock() + 300_000,
      attempts: 5,
    }
  }
  function drop(id: string) {
    const session = sessions.get(id)
    sessions.delete(id)
    if (session) for (const response of session.responses) response.destroy()
  }
  function expire() {
    const now = access.clock()
    auth.expire()
    while (failures.length && now - failures[0].at >= 60_000) failures.shift()
    if (pairing && pairing.expiresAt <= now) pairing = undefined
    for (const [id, session] of sessions) if (session.until <= now) drop(id)
  }
  function revoke() {
    pairing = undefined
    for (const id of sessions.keys()) drop(id)
  }
  function stop() {
    state = 'off'
    endpoint = undefined
    approvalUrl = error = undefined
    revoke()
    controller?.abort()
    controller = undefined
    listener?.close()
    listener?.closeAllConnections()
    listener = undefined
    process.off('exit', stop)
  }
  function status(): RemoteStatus {
    expire()
    return {
      ...auth.status(),
      state,
      origin: endpoint?.origin,
      approvalUrl,
      error,
      connected: sessions.size,
      code: pairing?.code,
      expiresAt: pairing?.expiresAt,
    }
  }

  function gateway(signal: AbortSignal) {
    const app = express()
    app.disable('x-powered-by')
    function identify(req: Request) {
      const ip = req.get('x-forwarded-for')!
      const id =
        (req.get('cookie') ?? '')
          .split(';')
          .map((s) => s.trim())
          .find((s) => s.startsWith(cookie + '='))
          ?.slice(cookie.length + 1) ?? ''
      const session = sessions.get(id)
      return { ip, id, session: session?.ip === ip ? session : undefined }
    }
    app.use((req, res, next) => {
      res.set({
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
        'X-Content-Type-Options': 'nosniff',
        'X-Frame-Options': 'DENY',
        'Cross-Origin-Resource-Policy': 'same-origin',
      })
      access.tick()
      if (signal.aborted || !endpoint || !access.active() || !fromServe(req, endpoint))
        return res.status(403).type('text').send('PC와 같은 계정으로 Tailscale에 연결한 뒤 다시 여세요.')
      if (req.method === 'POST') {
        const type =
          req.path === '/api/works/import'
            ? 'application/zip'
            : req.path === '/api/upload'
              ? 'image/*'
              : 'application/json'
        if (!req.is(type)) return res.sendStatus(415)
      }
      next()
    })
    const json = (limit: string) => express.json({ limit, inflate: false })
    const small = json('8kb')
    const normal = json('6mb')
    const assets = json('32mb')
    const manuscript = json('64mb')
    const exportCheck = json('4kb')
    app.use((req, res, next) => {
      if (req.method !== 'POST') return next()
      const path = req.path
      if (path === '/api/security/pair') return small(req, res, next)
      // Authenticate before accepting large snapshots. Binary transfers stream
      // through the same size checks and validators as on the PC.
      if (!identify(req).session) return res.status(401).json({ error: 'PC에서 다시 연결해 주세요.' })
      if (path.startsWith('/api/security/')) return small(req, res, next)
      if (!mobileRoute(req.method, path)) return res.sendStatus(403)
      if (path === '/api/upload' || path === '/api/works/import') return next()
      if (path === '/api/works/manuscript') return manuscript(req, res, next)
      if (path.endsWith('/export-check')) return exportCheck(req, res, next)
      if (path.endsWith('/guests') || ['/api/bots', '/api/actors', '/api/gallery'].includes(path))
        return assets(req, res, next)
      normal(req, res, next)
    })
    app.use((req, res, next) => {
      // Recheck after reading the body. The PC may have stopped sharing or locked in the meantime.
      access.tick()
      if (signal.aborted || !access.active()) return res.sendStatus(403)
      const { ip, id, session } = identify(req)
      const path = req.path
      if (req.method === 'GET') {
        // Only the built client is available before pairing. Never forward to the Vite dev middleware.
        if (/^\/(?:index\.html|echo\.svg|assets\/[\w.-]+\.(?:js|css|woff2)|art\/[\w-]+\.webp)?$/.test(path))
          return next()
        if (path === '/api/security/status') return res.json(mobileView(!!session))
      }
      if (req.method === 'POST' && path === '/api/security/pair') {
        if (auth.status().otpEnabled) {
          if (failures.length >= 15 || failures.filter((entry) => entry.ip === ip).length >= 5)
            return res.status(429).set('Retry-After', '60').json({
              error: '시도 횟수를 초과했습니다. 1분 뒤에 다시 시도하세요.',
            })
          if (!auth.verify(req.body?.code)) {
            failures.push({ ip, at: access.clock() })
            return res.status(400).json({
              error: '유효한 Google OTP 코드가 아닙니다. 새 6자리 코드로 다시 시도하세요.',
            })
          }
        } else if (!pairing || req.body?.code !== pairing.code) {
          if (pairing && --pairing.attempts === 0) pairing = undefined
          return res.status(400).json({
            error: '코드가 틀렸거나 만료되었습니다. PC에서 연결 코드를 확인하세요.',
          })
        }
        pairing = undefined
        if (session) drop(id)
        if (sessions.size >= 8) drop(sessions.keys().next().value!)
        const token = randomBytes(32).toString('base64url')
        sessions.set(token, {
          ip,
          until: access.clock() + lifetime,
          responses: new Set(),
        })
        res.cookie(cookie, token, { ...options, maxAge: lifetime })
        access.touch()
        return res.json(mobileView(true))
      }
      if (!session) return res.status(401).json({ error: 'PC에서 다시 연결해 주세요.' })
      if (req.method === 'POST' && path === '/api/security/logout') {
        drop(id)
        res.clearCookie(cookie, options)
        return res.json(mobileView(false))
      }
      if (req.method === 'POST' && path === '/api/security/activity') {
        access.touch()
        return res.json(mobileView(true))
      }
      if (req.method === 'GET' && access.bundledManual && path.startsWith('/manual/')) return next()
      if (!mobileRoute(req.method, path))
        return res.status(403).json({ error: 'PC에서만 사용할 수 있습니다.' })
      if (roomEdit.test(path) && !Number.isSafeInteger(req.body?.baseUpdated))
        return res.status(400).json({ error: '채팅방을 다시 열어 최신 기록을 확인해 주세요.' })
      session.responses.add(res)
      res.once('close', () => session.responses.delete(res))
      if (path === '/api/security/program') return access.program(req, res, next)
      paired.add(req)
      access.handle(req, res, next)
    })
    serveProduction(app, access.bundledManual ? resolve('manual') : undefined)
    const handler: ErrorRequestHandler = (_error, _req, res, _next) => {
      if (res.headersSent) return res.destroy()
      res.status(400).json({ error: '요청을 확인하세요.' })
    }
    app.use(handler)
    return app
  }

  function start() {
    if (controller) return
    if (auth.status().authError) throw Error(auth.status().authError)
    stop()
    if (driver === runServe && !existsSync('dist/index.html'))
      throw Error('모바일 화면을 먼저 빌드하세요. npm run build 실행 후 다시 시도하세요.')
    state = 'starting'
    controller = new AbortController()
    const { signal } = controller
    process.once('exit', stop)
    const server = createServer(gateway(signal))
    listener = server
    const fail = (reason?: unknown) => {
      if (signal.aborted) return
      const approval = approvalUrl
      stop()
      state = 'failed'
      approvalUrl = approval
      error =
        reason instanceof Error && /[가-힣]/.test(reason.message)
          ? reason.message
          : 'Tailscale 연결이 종료되었습니다. 연결 상태를 확인하고 다시 켜세요.'
    }
    server.on('error', fail)
    server.listen({ port: 0, host: '127.0.0.1', signal }, async () => {
      if (signal.aborted) return
      const address = server.address()
      if (!address || typeof address === 'string') return fail()
      try {
        await driver(address.port, signal, {
          approval(url) {
            if (signal.aborted) return
            state = 'approval'
            approvalUrl = url
          },
          ready(target) {
            if (signal.aborted || endpoint) return
            endpoint = target
            state = 'ready'
            approvalUrl = undefined
            if (!auth.status().otpEnabled) issueCode()
          },
        })
        fail()
      } catch (e) {
        fail(e)
      }
    })
  }
  function change(action: RemoteAction) {
    if (action === 'start') start()
    if (action === 'stop') {
      stop()
      if (auth.status().autoStart) auth.setAutoStart(false)
    }
    if (action === 'revoke') revoke()
    if (action === 'pair') {
      if (!endpoint) throw Error('Tailscale 연결을 먼저 켜세요.')
      issueCode()
    }
    return status()
  }
  function changeAuth(input: RemoteAuthRequest) {
    switch (input.action) {
      case 'begin':
        return auth.begin()
      case 'cancel':
        auth.cancel()
        break
      case 'auto-start':
        auth.setAutoStart(input.enabled)
        break
      case 'confirm':
      case 'disable':
        if (input.action === 'confirm') auth.confirm(input.code)
        else auth.disable()
        revoke()
        failures.length = 0
        if (endpoint && !auth.status().otpEnabled) issueCode()
        break
    }
    return status()
  }
  function autoStart() {
    if (!auth.status().autoStart || !access.active()) return
    try {
      start()
    } catch {
      stop()
      state = 'failed'
      error = '외부 접속을 자동으로 시작하지 못했습니다. PC에서 다시 켜세요.'
    }
  }
  return {
    status,
    change,
    changeAuth,
    autoStart,
    stop,
    expire,
    isPaired: (req: Request) => paired.has(req),
  }
}
