import { resolve } from 'node:path'
import { createApp } from './app.ts'
import { serveProduction } from './static.ts'

const port = Number(process.env.PORT || 3210)
const { app } = createApp(resolve(process.env.ECHO_DATA_DIR || 'data'))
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
app.listen(port, '127.0.0.1', () => console.log('Echo AI · http://127.0.0.1:' + port))
