import { bundledReference } from '../shared/models/reference.ts'
import type { FlexTarget } from '../shared/models/serviceTier.ts'

export function verifiedFlex(...models: Pick<FlexTarget, 'provider' | 'model'>[]) {
  return {
    labs: { flex: true },
    featureCatalog: {
      revision: bundledReference.revision + 1,
      asOf: bundledReference.asOf,
      flex: models.map(({ provider, model }) => ({ provider, model, verifiedAt: bundledReference.asOf })),
      cacheOptimization: [],
    },
  }
}
