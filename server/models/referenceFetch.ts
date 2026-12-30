import { createReadStream } from 'node:fs'
import { lstat } from 'node:fs/promises'
import { join } from 'node:path'
import { buffer } from 'node:stream/consumers'
import { isDeepStrictEqual } from 'node:util'
import bundled from '../../model-catalog.json' with { type: 'json' }
import { atomicFile } from '../security/protection.ts'
import {
  referenceFile,
  referenceLimit as limit,
  referenceSchema,
  type ReferenceDocument,
} from './referenceSchema.ts'

const builtin = referenceSchema.parse(bundled)
const url = 'https://catalog.echoai.cftm.net/' + referenceFile
type Result = { document: ReferenceDocument; source: 'remote' | 'saved' | 'builtin' }

function decode(bytes: Uint8Array) {
  return referenceSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)))
}

async function readCache(path: string) {
  const stat = await lstat(path)
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) return
  // The inclusive end bounds the read even if the file changes after lstat.
  const bytes = await buffer(createReadStream(path, { end: limit }))
  if (bytes.length <= limit) return decode(bytes)
}

async function download(signal: AbortSignal) {
  // The public reference never receives a connection URL, model ID, key or chat content.
  const response = await fetch(url, {
    headers: { Accept: 'application/json' },
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    signal,
  })
  const reader = response.body?.getReader()
  if (!reader) return
  const cancel = () => void reader.cancel().catch(() => {})
  signal.addEventListener('abort', cancel, { once: true })
  try {
    if (
      response.status !== 200 ||
      response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json' ||
      Number(response.headers.get('content-length')) > limit
    )
      return
    const bytes = Buffer.allocUnsafe(limit)
    let length = 0
    for (;;) {
      signal.throwIfAborted()
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) return decode(bytes.subarray(0, length))
      if (length + value.length > limit) return
      bytes.set(value, length)
      length += value.length
    }
  } finally {
    signal.removeEventListener('abort', cancel)
    cancel()
  }
}

function acceptable(candidate: ReferenceDocument, known: ReferenceDocument) {
  if (candidate.revision === known.revision) return isDeepStrictEqual(candidate, known)
  if (candidate.openrouter && known.openrouter && candidate.openrouter.asOf < known.openrouter.asOf)
    return false
  return candidate.revision > known.revision && candidate.asOf >= known.asOf
}

export function createReferenceFetch(dataDir: string) {
  const path = join(dataDir, referenceFile)
  let latest = builtin
  let pending: ReturnType<typeof start> | undefined

  async function check(signal: AbortSignal): Promise<Result> {
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(5000)])
    const [saved, remote] = await Promise.all([
      readCache(path).catch(() => undefined),
      download(timeout).catch(() => undefined),
    ])
    signal.throwIfAborted()
    if (saved && acceptable(saved, latest)) latest = saved
    if (remote && acceptable(remote, latest)) {
      latest = remote
      if (!isDeepStrictEqual(saved, latest)) {
        try {
          const content = JSON.stringify(latest)
          if (Buffer.byteLength(content) <= limit) atomicFile(path, content)
        } catch {
          // Keep the validated update in memory even if this folder is read-only.
        }
      }
      return { document: latest, source: 'remote' }
    }
    return { document: latest, source: latest === builtin ? 'builtin' : 'saved' }
  }

  function start() {
    const controller = new AbortController()
    const task = check(controller.signal).finally(() => {
      if (pending?.controller === controller) pending = undefined
    })
    return { task, controller, waiting: 0 }
  }

  async function refresh(signal: AbortSignal): Promise<Result> {
    signal.throwIfAborted()
    const job = (pending ??= start())
    job.waiting++
    // A closed editor must not cancel another editor's simultaneous refresh.
    try {
      return await new Promise<Result>((resolve, reject) => {
        const cancel = () => reject(signal.reason)
        signal.addEventListener('abort', cancel, { once: true })
        job.task.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
      })
    } finally {
      if (--job.waiting === 0 && pending === job) {
        pending = undefined
        job.controller.abort()
      }
    }
  }

  return { refresh, current: () => latest }
}
