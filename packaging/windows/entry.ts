import { createServer } from 'node:http'
import { isAbsolute, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { createSecureApp } from '../../server/security/security.ts'
import { serveProduction } from '../../server/http/static.ts'
import { createUpdater } from './updates.ts'

declare const ECHO_VERSION: string

// The launcher selects and locks the data folder before starting this process.
const folder = process.env.ECHO_DATA_DIR
if (!folder || !isAbsolute(folder)) throw Error('Echo.exe를 실행하세요.')
const updater = createUpdater(ECHO_VERSION, resolve(folder, '..', 'updates'))
const runtime = createSecureApp(folder, Date.now, updater.program)
serveProduction(runtime.app, resolve('manual'))

const server = createServer(runtime.app)
let fallback = false
server.on('error', (error: NodeJS.ErrnoException) => {
  if (fallback || (error.code !== 'EADDRINUSE' && error.code !== 'EACCES')) throw error
  fallback = true
  server.listen(0, '127.0.0.1')
})
server.once('listening', () => {
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('포트를 열 수 없습니다.')
  console.log(address.port)
})
server.listen(3321, '127.0.0.1')

// Use a private pipe instead of exposing process control through HTTP.
let closing = false
function close() {
  if (closing) return
  closing = true
  runtime.stopRemote()
  commands.close()
  const cleanup = updater.close()
  server.close(async () => {
    await cleanup
    const interrupted = runtime.busy()
    runtime.close()
    // Let completed GitHub requests drain on Windows. Only force an exit
    // when the launcher has interrupted an active model job.
    if (interrupted) process.exit(0)
  })
  // EventSource subscriptions otherwise keep the server alive indefinitely.
  setTimeout(() => server.closeAllConnections(), 750).unref()
}
const commands = createInterface({ input: process.stdin })
commands.on('close', close)
process.stdin.on('error', close)
commands.on('line', (line) => {
  if (closing) return
  // A lock is a one-way notification. Only requests get a stdout reply.
  if (line === 'lock') return runtime.lock()
  if (line === 'ticket') return console.log(runtime.createTicket())
  if (line.startsWith('update-')) return console.log(updater.command(line))
  if (line !== 'stop' && line !== 'status') return
  // Browser-initiated downloads can outlive the tab. Let the tray confirm before stopping.
  if (updater.downloading) console.log(runtime.busy() ? 'busy-downloading' : 'downloading')
  else if (runtime.busy()) console.log('busy')
  else if (line === 'status') console.log('idle')
  else {
    console.log('stopping')
    close()
  }
})
