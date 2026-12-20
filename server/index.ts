import { resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { createSecureApp } from './security/security.ts'
import { serveProduction } from './http/static.ts'

const port = Number(process.env.PORT || 3210)
const folder = resolve(process.env.ECHO_DATA_DIR || 'data')
const runtime = createSecureApp(folder)
for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.once(signal, () => {
    runtime.stopRemote()
    process.exit(0)
  })
const app = runtime.app
if (process.argv.includes('--dev')) {
  const { createServer } = await import('vite')
  const vite = await createServer({
    server: {
      middlewareMode: true,
      hmr: false,
      ws: false,
      cors: false,
      fs: {
        deny: [
          '**/private-notes/**',
          '**/AGENTS.md',
          '**/tmp/**',
          '**/data/**',
          '**/security.json',
          '**/store-*/**',
          '**/.stage-*/**',
          folder.replaceAll('\\', '/') + '/**',
          '**/*.sqlite*',
          '**/.env*',
          '**/.git/**',
          '**/*.{crt,pem}',
        ],
      },
    },
  })
  app.use(vite.middlewares)
} else {
  serveProduction(app)
}
const server = app.listen(port, '127.0.0.1', () => {
  const address = server.address()
  if (!address || typeof address === 'string') throw Error('서버 주소를 확인할 수 없습니다.')
  const launch = () =>
    console.log('Echo AI · http://127.0.0.1:' + address.port + '/#echo=' + runtime.createTicket())
  console.log('아래 실행 링크는 5분 동안 한 번만 유효합니다. 공유하지 마세요.')
  launch()
  if (process.stdin.isTTY) {
    console.log('새 링크를 받으려면 Enter 키를 누르세요.')
    createInterface({ input: process.stdin }).on('line', launch)
  }
})
