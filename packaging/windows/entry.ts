import { createServer } from 'node:http'
import { isAbsolute, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { createApp } from '../../server/app.ts'
import { serveProduction } from '../../server/static.ts'

// The launcher selects and locks the data folder before starting this process.
const folder = process.env.ECHO_DATA_DIR
if (!folder || !isAbsolute(folder)) throw Error('Echo.exe를 실행하세요.')
const { app, db } = createApp(folder)
serveProduction(app, resolve('manual'))

const server = createServer(app)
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
  server.close(() => {
    db.db.close()
    process.exit(0)
  })
  // EventSource subscriptions otherwise keep the server alive indefinitely.
  setTimeout(() => server.closeAllConnections(), 750).unref()
}
const commands = createInterface({ input: process.stdin })
commands.on('close', close)
process.stdin.on('error', close)
commands.on('line', (line) => {
  if ((line !== 'stop' && line !== 'status') || closing) return
  const active = db.db
    .prepare("SELECT 1 FROM room_jobs WHERE json_extract(body,'$.stage') IN ('answer','memory') LIMIT 1")
    .get()
  if (active) console.log('busy')
  else if (line === 'status') console.log('idle')
  else {
    console.log('stopping')
    close()
  }
})
