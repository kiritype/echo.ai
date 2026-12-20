import { GoogleAuth } from 'google-auth-library'
import type { ModelOption } from '../../shared/types.ts'
import { vertexTarget } from '../../shared/models/vertexTarget.ts'

const auth = new GoogleAuth({ scopes: ['https://www.googleapis.com/auth/cloud-platform'] })
export class VertexError extends Error {}

export async function vertexHeaders(url: string, accessToken: string, signal: AbortSignal) {
  signal.throwIfAborted()
  const target = vertexTarget(url)
  if (!target) throw new VertexError('Vertex AI 프로젝트 ID와 위치를 확인하세요.')
  let token = accessToken.trim()
  if (!token) {
    // GoogleAuth caches the client, refreshes short lived tokens and reads ADC on the server only.
    let reject!: (reason: unknown) => void
    const promise = new Promise<never>((_, fail) => {
      reject = fail
    })
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    try {
      token = (await Promise.race([auth.getAccessToken(), promise])) || ''
    } catch {
      // Raw auth errors can include account details or credential paths.
    } finally {
      signal.removeEventListener('abort', abort)
    }
  }
  signal.throwIfAborted()
  if (!token)
    throw new VertexError(
      'Google Cloud 기본 인증을 확인하세요. gcloud auth application-default login 후 다시 시도하거나 액세스 토큰을 입력하세요.',
    )
  return new Headers({ Authorization: 'Bearer ' + token, 'x-goog-user-project': target.project })
}

// Model Garden publishes model names, not project-specific permission or generation results.
export async function vertexCatalog(url: string, key: string, signal: AbortSignal) {
  const headers = await vertexHeaders(url, key, signal)
  const target = new URL('/v1beta1/publishers/google/models', url)
  target.searchParams.set('listAllVersions', 'true')
  target.searchParams.set('pageSize', '100')
  const models = new Map<string, ModelOption>()
  const seen = new Set<string>()
  for (;;) {
    const res = await fetch(target, { headers, signal, redirect: 'error' })
    if (!res.ok) {
      await res.body?.cancel()
      throw new VertexError(
        `Vertex AI 목록 조회 실패 (${res.status}). 프로젝트와 위치, 인증, Vertex AI API 사용 권한을 확인하세요. 모델 ID를 직접 지정할 수도 있어요.`,
      )
    }
    const data = await res.json()
    if (!Array.isArray(data?.publisherModels))
      throw new VertexError('Vertex AI에서 모델 목록을 받지 못했습니다. 모델 ID를 직접 지정하세요.')
    for (const model of data.publisherModels) {
      const id =
        typeof model?.name === 'string'
          ? model.name.match(/^publishers\/google\/models\/(gemini-[\w.@-]+)$/)?.[1]
          : ''
      if (id && !/(?:embedding|image|tts|live|audio|robotics)/i.test(id)) models.set(id, { id })
    }
    const next = data.nextPageToken
    if (!next) break
    if (typeof next !== 'string' || seen.has(next) || seen.size >= 50)
      throw new VertexError('Vertex AI 목록을 끝까지 읽지 못했습니다. 모델 ID를 직접 지정하세요.')
    seen.add(next)
    target.searchParams.set('pageToken', next)
  }
  return [...models.values()]
}
