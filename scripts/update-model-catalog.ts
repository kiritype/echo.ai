import { writeFile } from 'node:fs/promises'
import { routerInfo, type RouterListing } from '../shared/models/catalogSource.ts'
const url = 'https://openrouter.ai/api/v1/models'
const response = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(20000) })
if (!response.ok) throw Error('공개 모델 목록을 확인할 수 없습니다.')
const { data } = (await response.json()) as {
  data: (RouterListing & { id: string; architecture?: { output_modalities?: string[] } })[]
}
const models = data.filter(
  (m) =>
    m.architecture?.output_modalities?.includes('text') &&
    typeof m.id === 'string' &&
    /^[a-z0-9_.:/~+-]{1,200}$/i.test(m.id),
)
if (!models.length || new Set(models.map((m) => m.id)).size !== models.length)
  throw Error('공개 모델 목록을 확인해 주세요.')
const date = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Seoul' })
const result = {
  source: url,
  asOf: date,
  unit: 'USD per million text tokens; request in USD',
  models: Object.fromEntries(
    models.sort((a, b) => a.id.localeCompare(b.id, 'en')).map((m) => [m.id, routerInfo(m)]),
  ),
}
await writeFile(new URL('../openrouter-models.json', import.meta.url), JSON.stringify(result, null, 2) + '\n')
console.log(date, models.length)
