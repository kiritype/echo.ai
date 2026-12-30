import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import bundled from '../model-catalog.json' with { type: 'json' }
import { referenceLimit, referenceSchema } from '../server/models/referenceSchema.ts'

// Validate the same compact representation the installed app accepts on refresh.
const catalog = referenceSchema.parse(bundled)
const bytes = Buffer.byteLength(JSON.stringify(catalog))
if (bytes > referenceLimit) throw Error('내장 모델 카탈로그가 512 KiB를 초과합니다.')
if (!catalog.openrouter) throw Error('내장 모델 카탈로그에 OpenRouter 목록이 없습니다.')
const [candidate, ...extra] = process.argv.slice(2)
if (extra.length) throw Error('비교할 v3 파일 하나만 지정하세요.')
if (candidate) {
  const content = readFileSync(candidate)
  if (
    content.byteLength > referenceLimit ||
    !isDeepStrictEqual(catalog, JSON.parse(content.toString('utf8')))
  )
    throw Error('내장 모델 카탈로그와 배포 후보가 다르거나 형식이 올바르지 않습니다.')
  console.log('배포 후보와 내장 카탈로그 일치')
}
console.log(`내장 모델 카탈로그 · 버전 ${catalog.revision} · ${catalog.asOf} · ${bytes}바이트`)
