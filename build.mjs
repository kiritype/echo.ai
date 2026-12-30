import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { projectSource } from './source.mjs'
import {
  legacyFile,
  legacySchema,
  previousFile,
  previousSchema,
  referenceFile,
  referenceLimit,
  referenceSchema,
} from './schema.mjs'

// Older clients reject unknown fields. Remove one generation at a time,
// excluding empty rows and any aliases that would point to a missing model.
function withoutField(source, field, schema) {
  const result = { ...source, version: source.version - 1 }
  for (const provider of ['google', 'vertex', 'vertexRegional']) {
    result[provider] = Object.fromEntries(
      Object.entries(source[provider]).flatMap(([id, { [field]: omitted, ...rest }]) =>
        Object.keys(rest).some((key) => key !== 'asOf') ? [[id, rest]] : [],
      ),
    )
  }
  result.googleAliases = Object.fromEntries(
    Object.entries(source.googleAliases).filter(([, id]) => Object.hasOwn(result.google, id)),
  )
  return schema.parse(result)
}

function compatibleDocuments({ flex, openrouter, ...document }) {
  const previous = withoutField(document, 'cacheOptimization', previousSchema)
  const legacy = withoutField(previous, 'searchChat', legacySchema)
  return { previous, legacy }
}

export function compile(source) {
  return compileDocument(projectSource(JSON.parse(source)))
}

export function compileDocument(candidate) {
  const document = referenceSchema.parse(candidate)
  const output = JSON.stringify(document)
  const { previous, legacy } = compatibleDocuments(document)
  const previousOutput = JSON.stringify(previous)
  const legacyOutput = JSON.stringify(legacy)
  if ([output, previousOutput, legacyOutput].some((text) => Buffer.byteLength(text) > referenceLimit))
    throw Error('카탈로그의 크기가 512 KiB를 초과했습니다.')
  return { document, output, previousOutput, legacyOutput }
}

async function published(file, schema, request) {
  const response = await request('https://catalog.echoai.cftm.net/' + file, {
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(10000),
  })
  if (file === referenceFile && response.status === 404) return
  if (response.status !== 200 || !response.headers.get('content-type')?.match(/^application\/json(?:;|$)/i))
    throw Error('기존 공개 카탈로그를 확인할 수 없습니다. ' + file + ' HTTP ' + response.status)
  return schema.parse(await response.json())
}

function checkRevision(next, current) {
  if (current.openrouter && (!next.openrouter || next.openrouter.asOf < current.openrouter.asOf))
    throw Error('OpenRouter 기준일이 이전이거나 목록이 빠졌습니다.')
  if (next.revision < current.revision || next.asOf < current.asOf)
    throw Error('버전 또는 기준일이 공개된 카탈로그보다 이전입니다.')
  if (next.revision === current.revision && !isDeepStrictEqual(next, current))
    throw Error('카탈로그 내용을 변경했다면 revision을 올려 주세요.')
}

// Require both existing formats even on the first v3 deployment.
export async function checkPublished(next, request = fetch) {
  const { previous, legacy } = compatibleDocuments(next)
  const v1 = await published(legacyFile, legacySchema, request)
  checkRevision(legacy, v1)
  const v2 = await published(previousFile, previousSchema, request)
  checkRevision(previous, v2)
  const current = await published(referenceFile, referenceSchema, request)
  if (current) checkRevision(next, current)
  else if (next.revision <= Math.max(v1.revision, v2.revision))
    throw Error('형식 3 최초 게시 시 revision을 올려 주세요.')
}

export async function build(root, { workersCI = false, branch, request } = {}) {
  const { document, output, previousOutput, legacyOutput } = compile(
    await readFile(join(root, 'model-catalog.json'), 'utf8'),
  )
  if (workersCI) {
    if (branch !== 'catalog') throw Error('catalog 브랜치에서만 게시할 수 있습니다.')
    await checkPublished(document, request)
  }
  const dist = join(root, 'dist')
  await mkdir(dist, { recursive: true })
  if (!(await lstat(dist)).isDirectory()) throw Error('dist는 일반 디렉터리여야 합니다.')
  for (const entry of await readdir(dist, { withFileTypes: true })) {
    if (
      ![referenceFile, previousFile, legacyFile].includes(entry.name) ||
      !entry.isFile() ||
      (await lstat(join(dist, entry.name))).nlink !== 1
    )
      throw Error('dist에 허용되지 않은 파일이 있습니다. ' + entry.name)
  }
  await writeFile(join(dist, referenceFile), output)
  await writeFile(join(dist, previousFile), previousOutput)
  await writeFile(join(dist, legacyFile), legacyOutput)
  return document
}

if (import.meta.main) {
  const result = await build(import.meta.dirname, {
    workersCI: process.env.WORKERS_CI === '1',
    branch: process.env.WORKERS_CI_BRANCH,
  })
  console.log(
    'Echo 모델 카탈로그 · 버전 ' +
      result.revision +
      ' · ' +
      result.asOf +
      ' · ' +
      referenceFile +
      ' · ' +
      previousFile +
      ' · ' +
      legacyFile,
  )
}
