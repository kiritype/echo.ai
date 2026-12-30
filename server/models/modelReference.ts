import { catalogModelId } from '../../shared/models/modelCatalog.ts'
import {
  referenceEntry,
  routerReference,
  featureCatalog,
  featureProvider,
  type ModelReference,
  type ReferenceStatus,
} from '../../shared/models/reference.ts'
import type { ModelConfig, ModelOption, Settings } from '../../shared/types.ts'
import { createReferenceFetch } from './referenceFetch.ts'
import type { ReferenceDocument } from './referenceSchema.ts'

// Project the allowed fields onto a provider-listed ID. The catalog cannot
// add a model to the provider's list, change a request target or enable Flex.
function project(
  doc: ReferenceDocument,
  provider: NonNullable<ReturnType<typeof featureProvider>>,
  id: string,
): ModelReference | undefined {
  if (provider === 'openrouter') {
    // A missing section is a legacy catalog. A missing ID in a present
    // section withdraws its older estimates, even when still provider-listed.
    if (!doc.openrouter) return
    return routerReference(doc, id) ?? { revision: doc.revision, asOf: doc.openrouter.asOf }
  }
  const entry = referenceEntry(doc, provider, id)
  // Retain the revision even when a newer Vertex document drops a previously
  // supported ID. A missing grant must not resurrect an older saved one.
  if (
    !entry?.levels &&
    !entry?.rates &&
    entry?.searchChat === undefined &&
    entry?.cacheOptimization === undefined &&
    !(provider === 'vertex' && catalogModelId({ provider, model: id }).startsWith('gemini-4-'))
  )
    return
  const { levels, searchChat, rates, flexRates, validUntil, nextRates, nextFlexRates, cacheOptimization } =
    entry ?? {}
  return {
    revision: doc.revision,
    asOf: entry?.asOf ?? doc.asOf,
    ...(cacheOptimization !== undefined && { cacheOptimization }),
    levels,
    searchChat,
    rates,
    flexRates,
    validUntil,
    nextRates,
    nextFlexRates,
  }
}

export function createModelReference(dataDir: string) {
  const catalog = createReferenceFetch(dataDir)

  async function refresh(
    config: ModelConfig,
    options: ModelOption[],
    signal: AbortSignal,
  ): Promise<ReferenceStatus | undefined> {
    const provider = featureProvider(config)
    if (!provider) return
    const { document, source } = await catalog.refresh(signal)
    for (const option of options) {
      const reference = project(document, provider, option.id)
      if (reference) option.info = { ...option.info, reference }
    }
    return { source, revision: document.revision, asOf: document.asOf, features: featureCatalog(document) }
  }

  // An editor can request a revision, never supply prices or allowed levels.
  // Keep the applied row on unrelated saves, even after a restart.
  function validate(next: Settings, saved: Settings) {
    const doc = catalog.current()
    // Treat the editor's copy as a revision request only. Never merge grants:
    // omission in a newer document revokes support even for unrefreshed connections.
    const previous = saved.featureCatalog
    if (
      next.featureCatalog?.revision === doc.revision &&
      (!previous || (doc.revision >= previous.revision && doc.asOf >= previous.asOf))
    ) {
      next.featureCatalog = featureCatalog(doc)
    } else if (previous) next.featureCatalog = previous
    else delete next.featureCatalog
    const key = (connectionId: string, id: string) => JSON.stringify([connectionId, id])
    const prior = new Map(saved.modelCatalog?.map((e) => [key(e.connectionId, e.model), e.info.reference]))
    for (const entry of next.modelCatalog ?? []) {
      const c = next.connections?.find((item) => item.id === entry.connectionId)
      const provider = c && featureProvider(c)
      const requested = entry.info.reference?.revision
      delete entry.info.reference
      if (!provider || !c) continue
      const old = saved.connections?.find((item) => item.id === c.id)
      const id = catalogModelId({ provider: c.provider, model: entry.model })
      const last = old && featureProvider(old) === provider ? prior.get(key(c.id, id)) : undefined
      const verified = requested === doc.revision ? project(doc, provider, id) : undefined
      const row = verified && (!last || verified.revision >= last.revision) ? verified : last
      if (row) entry.info.reference = row
    }
  }
  return { refresh, validate }
}
