import bundled from '../model-catalog.json' with { type: 'json' }
import { referenceLimit, referenceSchema } from '../server/models/referenceSchema.ts'

// Validate the same compact representation the installed app accepts on refresh.
const catalog = referenceSchema.parse(bundled)
const bytes = Buffer.byteLength(JSON.stringify(catalog))
if (bytes > referenceLimit) throw Error('내장 모델 카탈로그가 512 KiB를 초과합니다.')
console.log(`내장 모델 카탈로그 · 버전 ${catalog.revision} · ${catalog.asOf} · ${bytes}바이트`)
