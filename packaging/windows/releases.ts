import { createHash, randomUUID } from 'node:crypto'
import { constants, copyFile, link, mkdir, open, unlink, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { text } from 'node:stream/consumers'
import { z } from 'zod'

const api = 'https://api.github.com/repos/kiritype/echo.ai/releases'
const archive = 'Echo-AI-windows-x64.zip'
const maxSize = 512 * 1024 * 1024
const hosts = new Set([
  'https://release-assets.githubusercontent.com',
  'https://objects.githubusercontent.com',
  'https://github-releases.githubusercontent.com',
])
const headers = { 'User-Agent': 'Echo-AI', 'X-GitHub-Api-Version': '2026-03-10' }

export class ReleaseError extends Error {}

export interface Release {
  tag: string
  size: number
  archiveId: number
  checksumId: number
  digest?: string | null
}

const metadata = z.object({
  tag_name: z.string(),
  draft: z.boolean(),
  prerelease: z.boolean(),
  assets: z.array(
    z.object({
      name: z.string(),
      id: z.int().positive(),
      state: z.string(),
      size: z.int().nonnegative(),
      digest: z.string().nullish(),
    }),
  ),
})

function version(tag: string) {
  const parts = /^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.exec(tag)?.slice(1).map(Number)
  if (!parts?.every(Number.isSafeInteger)) throw new ReleaseError('버전 형식을 확인할 수 없습니다.')
  return parts
}

// Bound the decoded bytes even for chunked or compressed responses.
async function* chunks(response: Response, limit: number) {
  const reader = response.body?.getReader()
  if (!reader) throw new ReleaseError('GitHub 응답이 비어 있습니다.')
  try {
    while (true) {
      const { value, done } = await reader.read()
      if (done) return
      limit -= value.length
      if (limit < 0) throw new ReleaseError('GitHub 응답이 허용 크기를 넘었습니다.')
      yield value
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

export async function checkRelease(
  currentVersion: string,
  request: typeof fetch = fetch,
  signal?: AbortSignal,
): Promise<Release | 'none' | 'current'> {
  const timeout = AbortSignal.timeout(12_000)
  const response = await request(api + '/latest', {
    headers: { ...headers, Accept: 'application/vnd.github+json' },
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
  })
  if (response.status !== 200) {
    await response.body?.cancel()
    if (response.status === 404) return 'none'
    if (response.status === 403 || response.status === 429)
      throw new ReleaseError('GitHub 요청이 제한됐습니다. 잠시 후 다시 확인하세요.')
    throw new ReleaseError('GitHub에서 새 버전을 확인하지 못했습니다.')
  }
  const body = await text(chunks(response, 1024 * 1024))
  let data: unknown
  try {
    data = JSON.parse(body)
  } catch {
    throw new ReleaseError('GitHub 응답을 읽을 수 없습니다.')
  }
  const parsed = metadata.safeParse(data)
  if (!parsed.success) throw new ReleaseError('릴리스 정보를 확인할 수 없습니다.')
  const { tag_name: tag, draft, prerelease, assets } = parsed.data
  if (draft || prerelease) return 'none'
  const latest = version(tag)
  const installed = version('v' + currentVersion.split('-')[0])
  const diff = latest.findIndex((n, i) => n !== installed[i])
  const newer = diff === -1 ? currentVersion.includes('-') : latest[diff] > installed[diff]
  if (!newer) return 'current'

  const find = (name: string, limit: number) => {
    const matches = assets.filter((asset) => asset.name === name)
    const asset = matches[0]
    if (matches.length !== 1 || asset.state !== 'uploaded' || !asset.size || asset.size > limit)
      throw new ReleaseError('Windows 배포 파일을 확인할 수 없습니다.')
    return asset
  }
  const zip = find(archive, maxSize)
  const checksum = find(archive + '.sha256', 1024)
  return { tag, size: zip.size, archiveId: zip.id, checksumId: checksum.id, digest: zip.digest }
}

// Fetch only the two asset IDs from the checked release. Never open URLs from its description.
async function asset(id: number, signal: AbortSignal, request: typeof fetch) {
  let url = api + '/assets/' + id
  for (let redirects = 0; redirects <= 2; redirects++) {
    const response = await request(url, {
      headers: { ...headers, Accept: 'application/octet-stream' },
      redirect: 'manual',
      signal,
    })
    if (response.status === 200) return response
    await response.body?.cancel()
    const target = response.headers.get('location')
    if (!target || ![301, 302, 303, 307, 308].includes(response.status)) break
    const next = new URL(target, url)
    if (next.protocol !== 'https:' || !hosts.has(next.origin) || next.username || next.password) break
    url = next.href
  }
  throw new ReleaseError('GitHub에서 배포 파일을 받지 못했습니다.')
}

// On NTFS the completed ZIP can be exposed in a single operation. Some
// restricted accounts and file systems only allow an exclusive copy.
async function publish(temp: string, path: string) {
  try {
    await link(temp, path)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== 'EPERM' && code !== 'EACCES' && code !== 'ENOTSUP') throw error
    await copyFile(temp, path, constants.COPYFILE_EXCL)
  }
}

export async function downloadRelease(
  release: Release,
  directory: string,
  onProgress: (percent: number) => void,
  signal: AbortSignal,
  request: typeof fetch = fetch,
): Promise<string> {
  const { tag, archiveId, checksumId, digest, size } = release
  version(tag)
  signal.throwIfAborted()
  const checksum = await asset(checksumId, AbortSignal.any([signal, AbortSignal.timeout(15_000)]), request)
  const line = (await text(chunks(checksum, 1024))).trimEnd()
  const expected = line.slice(0, 64).toLowerCase()
  if (
    !/^[a-f0-9]{64}$/.test(expected) ||
    line.slice(64) !== '  ' + archive ||
    (digest != null && digest.toLowerCase() !== 'sha256:' + expected)
  )
    throw new ReleaseError('배포 파일의 SHA-256 정보를 확인할 수 없습니다.')

  await mkdir(directory, { recursive: true })
  const temp = resolve(directory, randomUUID() + '.part')
  const file = await open(temp, 'wx')
  try {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(10 * 60_000)])
    const hash = createHash('sha256')
    let bytes = 0
    let progress = 0
    try {
      const response = await asset(archiveId, timeout, request)
      for await (const chunk of chunks(response, size)) {
        timeout.throwIfAborted()
        await file.writeFile(chunk)
        hash.update(chunk)
        bytes += chunk.length
        const percent = Math.min(99, Math.floor((bytes / size) * 100))
        if (percent !== progress) {
          progress = percent
          onProgress(percent)
        }
      }
    } finally {
      await file.close()
    }
    timeout.throwIfAborted()
    if (bytes !== size || hash.digest('hex') !== expected)
      throw new ReleaseError('파일 크기 또는 SHA-256이 일치하지 않습니다.')

    // Unlike a browser, Node does not mark Internet downloads for Windows.
    if (process.platform === 'win32')
      await writeFile(temp + ':Zone.Identifier', '[ZoneTransfer]\r\nZoneId=3\r\n')

    // Never replace an earlier download, even if another process creates it during verification.
    signal.throwIfAborted()
    const base = resolve(directory, 'Echo-AI-' + tag + '-windows-x64')
    let path = base + '.zip'
    try {
      await publish(temp, path)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      path = base + '-' + randomUUID() + '.zip'
      await publish(temp, path)
    }
    if (signal.aborted) {
      await unlink(path)
      signal.throwIfAborted()
    }
    onProgress(100)
    return path
  } finally {
    await unlink(temp)
  }
}
