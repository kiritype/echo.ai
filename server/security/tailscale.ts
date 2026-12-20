import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { promisify } from 'node:util'
import { z } from 'zod'

export type ServeEndpoint = { origin: string; login: string }
export type ServeDriver = (
  localPort: number,
  signal: AbortSignal,
  events: { ready: (endpoint: ServeEndpoint) => void; approval: (url: string) => void },
) => Promise<void>

const execute = promisify(execFile)
const missing = 'Tailscale을 찾을 수 없습니다. 이 PC에 Tailscale을 설치하고 로그인하세요.'
const failed = 'Tailscale Serve를 시작하지 못했습니다. Tailscale의 연결 상태와 HTTPS 사용 권한을 확인하세요.'

// Never search the current working directory (which can be an extracted ZIP).
function executable() {
  if (process.platform === 'win32') {
    const folder = process.env.ProgramW6432 || process.env.ProgramFiles
    if (!folder || !/^[a-z]:\\Program Files$/i.test(folder)) throw Error(missing)
    return join(folder, 'Tailscale', 'tailscale.exe')
  }
  const found = [
    '/usr/bin/tailscale',
    '/usr/local/bin/tailscale',
    '/opt/homebrew/bin/tailscale',
    '/Applications/Tailscale.app/Contents/MacOS/Tailscale',
  ].find(existsSync)
  if (!found) throw Error(missing)
  return found
}

const identity = z.object({
  Self: z.object({ DNSName: z.string(), UserID: z.int().positive() }),
  User: z.record(z.string(), z.object({ LoginName: z.string() })),
})
const ports = z.object({
  TCP: z.record(z.string(), z.unknown()).optional(),
  Web: z.record(z.string(), z.unknown()).optional(),
  AllowFunnel: z.record(z.string(), z.boolean()).optional(),
})
const config = ports.extend({ Foreground: z.record(z.string(), ports).optional() }).nullable()

function selectPort(value: unknown) {
  const parsed = config.safeParse(value)
  if (!parsed.success) throw Error('Tailscale의 기존 Serve 설정을 확인할 수 없습니다.')
  const settings = parsed.data ?? {}
  const used = new Set<string>()
  for (const item of [settings, ...Object.values(settings.Foreground ?? {})]) {
    for (const port of Object.keys(item.TCP ?? {})) used.add(port)
    for (const host of [...Object.keys(item.Web ?? {}), ...Object.keys(item.AllowFunnel ?? {})])
      used.add(host.slice(host.lastIndexOf(':') + 1))
  }
  const port = [443, 8443, 10000].find((port) => !used.has(String(port)))
  if (!port) throw Error('Tailscale에서 443, 8443, 10000 포트가 모두 사용 중입니다.')
  return port
}

// Foreground Serve owns one ephemeral WatchIPNBus session. Ending only that
// process releases our route without clearing other applications' shares.
export function createServeDriver(file: string, prefix: string[] = []): ServeDriver {
  return async (localPort, signal, events) => {
    if (signal.aborted) return
    if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) throw Error(failed)
    const options = { windowsHide: true, cwd: dirname(file) }
    async function inspect(args: string[]): Promise<unknown> {
      try {
        const { stdout } = await execute(file, [...prefix, ...args], { ...options, signal, timeout: 8000 })
        return JSON.parse(stdout)
      } catch (error) {
        if (signal.aborted) return null
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw Error(missing)
        throw Error('Tailscale 상태를 읽지 못했습니다. 앱을 실행하고 연결과 권한을 확인하세요.')
      }
    }
    const status = await inspect(['status', '--json', '--peers=false'])
    if (signal.aborted) return
    if (!z.object({ BackendState: z.literal('Running') }).safeParse(status).success)
      throw Error('이 PC에서 Tailscale에 로그인하고 연결한 후 다시 켜세요.')
    const result = identity.safeParse(status)
    const self = result.data?.Self
    const login = self && result.data?.User[self.UserID]?.LoginName
    if (!login || !/^[!-~]+$/.test(login))
      throw Error(
        '이 PC의 Tailscale 계정을 확인하지 못했습니다. 개인 계정으로 로그인하고 앱을 업데이트하세요.',
      )
    const host = self.DNSName.toLowerCase().replace(/\.$/, '')
    if (host.length > 253 || !/^(?:[a-z0-9][a-z0-9-]{0,62}\.){2,}ts\.net$/.test(host))
      throw Error('Tailscale의 기기 주소를 확인하지 못했습니다. MagicDNS 설정을 확인하세요.')
    const existing = await inspect(['serve', 'status', '--json'])
    if (signal.aborted) return
    const port = selectPort(existing)
    const origin = 'https://' + host + (port === 443 ? '' : ':' + port)
    const destination = 'http://127.0.0.1:' + localPort
    const args = [...prefix, 'serve', '--https=' + port, destination]
    await new Promise<void>((resolve, reject) => {
      const child = spawn(file, args, { ...options, stdio: ['ignore', 'pipe', 'pipe'] })
      const stop = () => {
        if (!child.killed) child.kill()
      }
      process.once('exit', stop)
      signal.addEventListener('abort', stop, { once: true })
      let ready = false
      let approval = false
      let message = failed
      let timer = setTimeout(stop, 20_000)
      child.once('error', () => {
        message = failed
      })
      child.once('close', () => {
        clearTimeout(timer)
        signal.removeEventListener('abort', stop)
        process.off('exit', stop)
        if (signal.aborted) resolve()
        else
          reject(Error(ready ? 'Tailscale Serve 연결이 종료되었습니다. 외부 접속을 다시 켜세요.' : message))
      })

      // Never expose arbitrary CLI output or forward URLs from diagnostics.
      for (const stream of [child.stdout, child.stderr]) {
        let output = ''
        stream.setEncoding('utf8').on('data', (chunk: string) => {
          if (signal.aborted || ready || child.killed) return
          output += chunk
          if (output.length > 16_384 || output.includes('Available on the internet:')) {
            stop()
            return
          }
          const lines = output
            .split(/\r?\n/)
            .slice(0, -1)
            .map((line) => line.trim())
          const url = lines.find((line) =>
            /^https:\/\/login\.tailscale\.com\/f\/serve\?node=[\w-]+$/.test(line),
          )
          if (url && !approval) {
            approval = true
            message = 'Tailscale에서 Serve 사용을 승인한 후 외부 접속을 다시 켜세요.'
            clearTimeout(timer)
            timer = setTimeout(stop, 300_000)
            events.approval(url)
          }
          if (stream !== child.stdout || signal.aborted || !lines.includes('Press Ctrl+C to exit.')) return
          if (
            !lines.includes('Available within your tailnet:') ||
            !lines.includes(origin + '/') ||
            !lines.includes('|-- proxy ' + destination)
          ) {
            stop()
            return
          }
          ready = true
          clearTimeout(timer)
          events.ready({ origin, login })
        })
      }
    })
  }
}

export const runServe: ServeDriver = async (...args) => createServeDriver(executable())(...args)
