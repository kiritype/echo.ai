import { catalogModelId } from '../../shared/models/modelCatalog.ts'
import {
  referenceEntry,
  referenceProvider,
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
  provider: NonNullable<ReturnType<typeof referenceProvider>>,
  id: string,
): ModelReference | undefined {
  const entry = referenceEntry(doc, provider, id)
  if (!entry || (!entry.levels && !entry.rates && entry.searchChat === undefined)) return
  const { levels, searchChat, rates, flexRates, validUntil, nextRates, nextFlexRates } = entry
  return {
    revision: doc.revision,
    asOf: entry.asOf ?? doc.asOf,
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
    const provider = referenceProvider(config)
    if (!provider) return
    const { document, source } = await catalog.refresh(signal)
    for (const option of options) {
      const reference = project(document, provider, option.id)
      if (reference) option.info = { ...option.info, reference }
    }
    return { source, revision: document.revision, asOf: document.asOf }
  }

  // An editor can request a revision, never supply prices or allowed levels.
  // Keep the applied row on unrelated saves, even after a restart.
  function validate(next: Settings, saved: Settings) {
    const doc = catalog.current()
    const key = (connectionId: string, id: string) => JSON.stringify([connectionId, id])
    const prior = new Map(saved.modelCatalog?.map((e) => [key(e.connectionId, e.model), e.info.reference]))
    for (const entry of next.modelCatalog ?? []) {
      const c = next.connections?.find((item) => item.id === entry.connectionId)
      const provider = c && referenceProvider(c)
      const requested = entry.info.reference?.revision
      delete entry.info.reference
      if (!provider || !c) continue
      const old = saved.connections?.find((item) => item.id === c.id)
      const id = catalogModelId({ provider: c.provider, model: entry.model })
      const last = old && referenceProvider(old) === provider ? prior.get(key(c.id, id)) : undefined
      const verified = requested === doc.revision ? project(doc, provider, id) : undefined
      const row = verified && (!last || verified.revision >= last.revision) ? verified : last
      if (row) entry.info.reference = row
    }
  }
  return { refresh, validate }
}
