import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { referenceFile, referenceLimit, referenceSchema } from './schema.mjs'

const publicURL = 'https://catalog.echoai.cftm.net/' + referenceFile

export function compile(source) {
  const document = referenceSchema.parse(JSON.parse(source))
  const output = JSON.stringify(document)
  if (Buffer.byteLength(output) > referenceLimit) throw Error('카탈로그의 크기가 512 KiB를 초과했습니다.')
  return { document, output }
}

// Workers Builds can use shallow clones. Compare with the published document,
// which also handles retries and pushes containing more than one commit.
export async function checkPublished(next, request = fetch) {
  let response
  try {
    response = await request(publicURL, {
      credentials: 'omit',
      redirect: 'error',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    })
  } catch (error) {
    // The first build can precede creation of the custom domain.
    if (next.revision === 1 && error.cause?.code === 'ENOTFOUND') return
    throw error
  }
  if (next.revision === 1 && response.status === 404) return
  if (response.status !== 200 || !response.headers.get('content-type')?.match(/^application\/json(?:;|$)/i))
    throw Error('기존 공개 카탈로그를 확인할 수 없습니다. HTTP ' + response.status)
  const current = referenceSchema.parse(await response.json())
  if (next.revision < current.revision || next.asOf < current.asOf)
    throw Error('버전 또는 기준일이 공개된 카탈로그보다 이전입니다.')
  if (next.revision === current.revision && !isDeepStrictEqual(next, current))
    throw Error('카탈로그 내용을 변경했다면 revision을 올려 주세요.')
}

export async function build(root, { workersCI = false, branch, request } = {}) {
  const { document, output } = compile(await readFile(join(root, 'model-catalog.json'), 'utf8'))
  if (workersCI) {
    if (branch !== 'catalog') throw Error('catalog 브랜치에서만 게시할 수 있습니다.')
    await checkPublished(document, request)
  }
  const dist = join(root, 'dist')
  await mkdir(dist, { recursive: true })
  if (!(await lstat(dist)).isDirectory()) throw Error('dist는 일반 디렉터리여야 합니다.')
  for (const entry of await readdir(dist, { withFileTypes: true })) {
    if (entry.name !== referenceFile || !entry.isFile() || (await lstat(join(dist, entry.name))).nlink !== 1)
      throw Error('dist에 허용되지 않은 파일이 있습니다. ' + entry.name)
  }
  await writeFile(join(dist, referenceFile), output)
  return document
}

if (import.meta.main) {
  const result = await build(import.meta.dirname, {
    workersCI: process.env.WORKERS_CI === '1',
    branch: process.env.WORKERS_CI_BRANCH,
  })
  console.log('Echo 모델 카탈로그 · 버전 ' + result.revision + ' · ' + result.asOf + ' · ' + referenceFile)
}
