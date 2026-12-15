// Run explicitly, offline, after reviewing the named functions in the local work.
// The server never compiles uploaded or model-supplied code.
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { buildSync, transformSync } from 'esbuild'
import { widgetKey } from '../widgetKey.ts'
import { uuidSchema, botSchema } from '../server/schema.ts'

const [id, ...names] = process.argv.slice(2)
if (!id || !names.length) throw Error('npm run widgets:prepare -- 작품ID 검토한함수명 [함수명 …]')
const dir = resolve(process.env.ECHO_DATA_DIR || 'data')
const db = new DatabaseSync(join(dir, 'echo.sqlite'), { readOnly: true })
const row = db.prepare('SELECT body FROM bots WHERE id = ?').get(uuidSchema.parse(id))
db.close()
if (!row) throw Error('작품 ID를 확인하세요.')
const bot = botSchema.parse(JSON.parse(String(row.body)))
const runtime = buildSync({
  entryPoints: ['src/widgetRuntime.tsx'],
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
  writeFileSync(join(dir, 'widgets', key + '.js'), script)
  console.log('준비 완료 · ' + name + ' · ' + key.slice(0, 12))
}
