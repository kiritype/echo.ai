import type { ModelConfig, ModelOption, Settings } from '../../shared/types.ts'
import { catalogModelId } from '../../shared/models/modelCatalog.ts'
import { appliedFeatures, featureProvider } from '../../shared/models/reference.ts'
import { flexProvider, flexTarget, type FlexInfo } from '../../shared/models/serviceTier.ts'
import { googleFlex } from './googleFlex.ts'
import { openaiFlex } from './openaiFlex.ts'
import { routerFlexDetail, routerFlexIndex } from './routerFlex.ts'

const router = 'https://openrouter.ai/api/v1/'
const routerModel = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/i

// These are public catalog resources. Never forward model request headers, cookies,
// credentials, the configured API URL or conversation content.
async function publicText(url: string, signal: AbortSignal, json = false) {
  const response = await fetch(url, {
    headers: { Accept: json ? 'application/json' : 'text/markdown' },
    credentials: 'omit',
    redirect: 'error',
    signal,
  })
  const limit = json ? 4_000_000 : 750_000
  if (!response.ok || !response.body || Number(response.headers.get('content-length')) > limit) {
    await response.body?.cancel()
    return
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let result = '',
    bytes = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) return result + decoder.decode()
      bytes += value.byteLength
      if (bytes > limit) return
      result += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
}

async function publicJSON(path: string, signal: AbortSignal): Promise<unknown> {
  try {
    const text = await publicText(router + path, signal, true)
    if (text) return JSON.parse(text)
  } catch {
    // A failed price lookup cannot invalidate the authenticated model list.
  }
}

async function directPrices(provider: 'google' | 'openai', signal: AbortSignal, at: number) {
  if (provider === 'openai') {
    const prices = await publicText('https://developers.openai.com/api/docs/pricing.md', signal)
    return prices && openaiFlex(prices)
  }
  const [support, prices] = await Promise.all([
    publicText('https://aistudio.google.com/docs/flex-inference.md', signal),
    publicText('https://aistudio.google.com/docs/pricing.md', signal),
  ])
  return support && prices && googleFlex(support, prices, at)
}

type Lookup = { verified: Map<string, FlexInfo>; listed: Set<string> }
const key = (provider: string, id?: string) => JSON.stringify([provider, id])

// Public results are remembered for the settings editor, not globally trusted
// from a client-supplied list of prices and capabilities.
export function createFlexCatalog() {
  const lookups = new Map<string, Lookup>()
  async function refresh(
    config: ModelConfig,
    options: ModelOption[],
    focus: string[],
    signal: AbortSignal,
    detail = false,
  ) {
    const provider = flexProvider(config)
    if (!provider || !options.length) return {}
    const connection = key(provider, config.connectionId)
    const previous = lookups.get(connection)
    const listed = detail ? previous?.listed : new Set(options.map((o) => o.id))
    if (!listed || (detail && (provider !== 'openrouter' || options.some((o) => !listed.has(o.id)))))
      throw Error('모델 목록을 다시 조회하세요.')
    const abort = AbortSignal.any([signal, AbortSignal.timeout(7000)])
    const at = Date.now()
    const checkedAt = new Date(at).toISOString().slice(0, 10)
    const verified = new Map<string, FlexInfo>()
    const reviewed: string[] = []
    let partial = false
    try {
      if (provider === 'openrouter') {
        // ZDR lists many providers but is not exhaustive. Use only positive
        // matches, and query active and newly selected models individually.
        const ids = [
          ...new Set([
            ...focus,
            ...options.filter((o) => flexTarget({ ...config, model: o.id })).map((o) => o.id),
          ]),
        ]
          .filter((id) => listed.has(id) && routerModel.test(id) && id.length <= 200)
          .slice(0, 6)
        const [index, details] = await Promise.all([
          detail ? undefined : publicJSON('endpoints/zdr', abort).then(routerFlexIndex),
          Promise.all(
            ids.map(async (id) =>
              routerFlexDetail(await publicJSON('models/' + id + '/endpoints', abort), id),
            ),
          ),
        ])
        if (index) {
          if (!index.size) partial = true
          for (const [id, quote] of index)
            if (listed.has(id)) verified.set(id, { provider, checkedAt, supported: true, ...quote })
        }
        for (const [i, id] of ids.entries()) {
          reviewed.push(id)
          const quote = details[i]
          if (quote) verified.set(id, { provider, checkedAt, ...quote })
          else partial = true
        }
      } else {
        const quotes = await directPrices(provider, abort, at)
        if (!quotes) partial = true
        else
          for (const { id } of options) {
            const quote = quotes.get(id)
            verified.set(id, { provider, checkedAt, supported: !!quote, ...quote })
          }
      }
    } catch {
      partial = true
    }
    signal.throwIfAborted()
    for (const o of options) {
      const flex = verified.get(o.id)
      if (flex) o.info = { ...o.info, flex }
    }
    if (detail && previous !== lookups.get(connection))
      throw Error('모델 목록이 변경되었습니다. 다시 조회하세요.')
    for (const [id, prior] of previous?.verified ?? [])
      if (listed.has(id) && !verified.has(id)) verified.set(id, prior)
    lookups.delete(connection)
    lookups.set(connection, { listed, verified })
    if (lookups.size > 100) lookups.delete(lookups.keys().next().value!)
    return { reviewed, partial }
  }

  function validate(next: Settings, saved: Settings) {
    const prior = new Map<string, FlexInfo>()
    for (const { connectionId, model, info } of saved.modelCatalog ?? []) {
      const flex = info.flex
      if (flex) prior.set(key(connectionId, catalogModelId({ provider: flex.provider, model })), flex)
    }
    const seen = new Set<string>()
    for (const entry of next.modelCatalog ?? []) {
      const c = next.connections?.find((c) => c.id === entry.connectionId)
      const provider = c && flexProvider(c)
      const model = provider ? catalogModelId({ provider, model: entry.model }) : entry.model
      const id = key(entry.connectionId, model)
      seen.add(id)
      const last = prior.get(id)
      const observed = provider && lookups.get(key(provider, entry.connectionId))?.verified.get(model)
      const verified =
        ((entry.info.flex || observed?.supported === false) && observed) ||
        (last?.provider === provider && last)
      if (verified) entry.info.flex = verified
      else delete entry.info.flex
    }
    // Older editors may omit the model list. Retain a provider veto for any
    // otherwise eligible route until a new lookup supersedes it.
    for (const c of next.connections ?? []) {
      const provider = featureProvider(c)
      if (!provider) continue
      for (const grant of appliedFeatures(next.featureCatalog).flex) {
        if (grant.provider !== provider) continue
        const id = key(c.id, grant.model)
        if (seen.has(id)) continue
        const last = prior.get(id)
        const observed: FlexInfo | undefined = lookups.get(key(provider, c.id))?.verified.get(grant.model)
        const denied: FlexInfo | undefined = observed?.supported === false ? observed : last
        if (denied?.provider !== provider || denied.supported) continue
        const entries = (next.modelCatalog ??= [])
        if (entries.length >= 3000) throw Error('모델 목록을 다시 조회하세요.')
        entries.push({ connectionId: c.id, model: grant.model, info: { flex: denied } })
      }
    }
  }
  return { refresh, validate }
}
