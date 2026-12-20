// Run explicitly, offline, after reviewing the named functions in the local work.
// The server never compiles uploaded or model-supplied code.
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { atomicFile, lease, readProfile, unprotect } from '../server/security/protection.ts'
import { openMemory } from '../server/security/secureStore.ts'
import { seal } from '../server/security/cryptoBox.ts'
import { join, resolve } from 'node:path'
import { buildSync, transformSync } from 'esbuild'
import { widgetKey } from '../shared/widgets/widgetKey.ts'
import { uuidSchema, botSchema } from '../server/storage/schema.ts'

const [id, ...names] = process.argv.slice(2)
if (!id || !names.length) throw Error('npm run widgets:prepare -- 작품ID 검토한함수명 [함수명 …]')
async function promptPassword() {
  if (!process.stdin.isTTY) throw Error('대화형 터미널에서 실행하세요.')
  const mute = new Writable({
    write(_chunk, _encoding, done) {
      done()
    },
  })
  const rl = createInterface({ input: process.stdin, output: mute, terminal: true })
  const controller = new AbortController()
  rl.on('SIGINT', () => controller.abort())
  process.stderr.write('Echo 비밀번호 (입력 숨김) ')
  try {
    return await rl.question('', { signal: controller.signal })
  } finally {
    rl.close()
    process.stderr.write('\n')
  }
}
const root = resolve(process.env.ECHO_DATA_DIR || 'data')
const guard = lease(root)
let dataKey: Buffer | undefined
try {
  const profile = readProfile(root)
  const dir = join(root, profile?.folder ?? '.')
  if (profile?.encryptData)
    dataKey = unprotect(profile, profile.mode === 'password' ? await promptPassword() : '')
  const db = dataKey
    ? openMemory(join(dir, 'echo.sqlite.enc'), dataKey)
    : new DatabaseSync(join(dir, 'echo.sqlite'), { readOnly: true })
  const row = db.prepare('SELECT body FROM bots WHERE id = ?').get(uuidSchema.parse(id))
  db.close()
  if (!row) throw Error('작품 ID를 확인하세요.')
  const bot = botSchema.parse(JSON.parse(String(row.body)))
  const runtime = buildSync({
    entryPoints: ['src/widgets/widgetRuntime.tsx'],
    bundle: true,
    write: false,
    format: 'iife',
    globalName: 'EchoFrame',
    define: { 'process.env.NODE_ENV': '"production"' },
    minify: true,
    legalComments: 'inline',
  }).outputFiles[0].text
  const plans = await Promise.all(
    [...new Set(names)].map(async (name) => {
      const component = bot.components.find((c) => c.name === name)
      if (!component || !component.code.trimStart().startsWith('function ' + name + '('))
        throw Error('이름이 일치하는 함수 선언이 필요합니다. ' + name)
      // Transform a string, not a bundler entry point. Never resolve imports from a work.
      const source =
        '(function({React,useState,useMemo,useEffect,useRef,useCallback,sendMessage}){\n' +
        component.code +
        '\nEchoFrame.mount(' +
        name +
        ')\n})(EchoFrame)'
      const { code } = transformSync(source, {
        loader: 'jsx',
        jsxFactory: 'EchoFrame.element',
        jsxFragment: 'React.Fragment',
        minify: true,
        logLevel: 'silent',
      })
      return { name, key: await widgetKey(bot.id, component), script: runtime + '\n' + code }
    }),
  )
  mkdirSync(join(dir, 'widgets'), { recursive: true })
  for (const { name, key, script } of plans) {
    const nameOnDisk = 'widgets/' + key + '.js'
    atomicFile(join(dir, nameOnDisk), dataKey ? seal(dataKey, Buffer.from(script), nameOnDisk) : script)
    console.log('준비 완료 · ' + name + ' · ' + key.slice(0, 12))
  }
} finally {
  dataKey?.fill(0)
  guard.close()
}
