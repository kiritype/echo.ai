import { isDeepStrictEqual } from 'node:util'
import { z } from 'zod'
import {
  routerTargets,
  type RouterCredit,
  type RouterReading,
} from '../../shared/models/openRouterCredits.ts'
import type { UsageEntry } from '../../shared/securityTypes.ts'
import { keyMask, type Settings } from '../../shared/types.ts'
import { DEFAULT_URLS } from './providers.ts'

const amount = z.number().nonnegative()
const creditsResponse = z.object({
  data: z.object({
    total_credits: amount,
    total_usage: amount,
    grant_credits: amount.optional(),
    grant_usage: amount.optional(),
  }),
})

async function lookup(key: string, signal: AbortSignal): Promise<RouterReading> {
  try {
    const response = await fetch(DEFAULT_URLS.openrouter + '/credits', {
      headers: { Authorization: 'Bearer ' + key },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    })
    if (!response.ok) {
      await response.body?.cancel()
      return { error: response.status === 401 || response.status === 403 ? 'auth' : 'unavailable' }
    }
    const { data } = creditsResponse.parse(await response.json())
    const { grant_credits, grant_usage } = data
    // Grant credits can expire or apply only to certain models. Keep them separate.
    return {
      balanceUsd: data.total_credits - data.total_usage,
      ...(grant_credits !== undefined &&
        grant_usage !== undefined && { grantUsd: grant_credits - grant_usage }),
      checkedAt: Date.now(),
    }
  } catch {
    return { error: 'unavailable' }
  }
}

function accounts(settings: Settings) {
  return routerTargets(settings).map((target) => {
    const { apiKey, baseUrl } = settings[target.role]
    return { ...target, apiKey: apiKey.trim(), baseUrl }
  })
}

// A room may still be using an account which is no longer a new chat default.
function routerConnections(settings: Settings) {
  return settings.connections?.filter((connection) => connection.provider === 'openrouter') ?? []
}

export function createOpenRouterCredits(usage?: (entry: UsageEntry) => void) {
  // Share only simultaneous lookups. After a model call a new read must not
  // join one that started before the charge, even if that read is still pending.
  const pending = new Map<string, Promise<RouterReading>>()
  let session = new AbortController()
  function readKey(key: string, signal: AbortSignal) {
    const existing = pending.get(key)
    if (existing) return existing
    usage?.({ at: Date.now(), provider: 'openrouter', model: '', role: 'credits' })
    const fresh = lookup(key, signal).finally(() => {
      if (pending.get(key) === fresh) pending.delete(key)
    })
    pending.set(key, fresh)
    return fresh
  }
  async function read(settings: Settings): Promise<RouterCredit[]> {
    const { signal } = session
    const results = await Promise.all(
      accounts(settings).map(async ({ connectionId, apiKey, baseUrl }): Promise<RouterCredit> => {
        if (
          (baseUrl && baseUrl !== DEFAULT_URLS.openrouter) ||
          apiKey === keyMask ||
          apiKey.startsWith('oauth:')
        )
          return { connectionId, error: 'auth' }
        return { connectionId, ...(await readKey(apiKey, signal)) }
      }),
    )
    return signal.aborted ? [] : results
  }
  return {
    read,
    invalidate: () => pending.clear(),
    changed: (before: Settings, after: Settings) =>
      !isDeepStrictEqual(accounts(before), accounts(after)) ||
      !isDeepStrictEqual(routerConnections(before), routerConnections(after)),
    reset() {
      session.abort()
      session = new AbortController()
      pending.clear()
    },
  }
}
