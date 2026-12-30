import { catalogModelId, publicModels } from '../../../shared/models/modelCatalog.ts'
import { keyRequired, sameModel, uniqueChoices } from '../../../shared/models/modelChoices.ts'
import type { ModelConnection, ModelOption, ModelRef, Settings } from '../../../shared/types.ts'

export function canRefreshModels(c: ModelConnection) {
  return !keyRequired(c) && (!['custom', 'vertex'].includes(c.provider) || !!c.baseUrl)
}

export function toggleModelFavorite(favorites: ModelRef[], ref: ModelRef) {
  return favorites.some((item) => sameModel(item, ref))
    ? favorites.filter((item) => !sameModel(item, ref))
    : [...favorites, { connectionId: ref.connectionId, model: ref.model }]
}

const norm = (value: string) => value.toLowerCase().replace(/[\s/_.-]+/g, '')

// Both global model browsers use the same sources. Room pickers never call this.
export function modelPickerRows(
  settings: Pick<Settings, 'modelFavorites' | 'modelCatalog' | 'recentModels'>,
  c: ModelConnection,
  current: ModelRef[],
  live: ModelOption[] | undefined,
  includePublic: boolean,
  term: string,
  draftFavorites: ModelRef[] = [],
) {
  const options = new Map(live?.map((o) => [o.id, o]))
  const choice = (model: string) => ({ connectionId: c.id, model })
  const refs = uniqueChoices(
    [c],
    current,
    settings.modelFavorites ?? [],
    settings.recentModels ?? [],
    [...options.keys()].map(choice),
    (settings.modelCatalog ?? []).filter((x) => x.connectionId === c.id).map((x) => choice(x.model)),
    includePublic && !live?.length ? publicModels(c).map(choice) : [],
    // Retain a new star if a subsequent refresh drops the model. Do not reorder listed rows.
    draftFavorites,
  )
  const query = norm(term)
  return refs
    .map((ref) => ({
      ref,
      c,
      option: options.get(catalogModelId({ provider: c.provider, model: ref.model })),
    }))
    .filter(
      ({ ref, option }) =>
        !query || [ref.model, c.name, option?.name ?? ''].some((s) => norm(s).includes(query)),
    )
}
