import type { ModelConfig, ModelInfo, Settings } from '../types.ts'
import { labEnabled } from '../../labs/registry.ts'
import { catalogFlex } from './modelCatalog.ts'
import { flexQuote, flexTarget, matchesFlex, type FlexInfo, type FlexTarget } from './serviceTier.ts'

type Route = Pick<ModelConfig, 'provider' | 'model' | 'connectionId' | 'baseUrl'>
type FlexSettings = Pick<Settings, 'labs' | 'modelCatalog' | 'featureCatalog'>

export function verifiedFlexQuote(settings: FlexSettings, route: Route, info: ModelInfo) {
  const access = roomFlex(settings, route, undefined, info.flex)
  return access.target && flexQuote(route, { ...info, flex: access.info })
}

export function roomFlex(settings: FlexSettings, route: Route, preference?: FlexTarget, info?: FlexInfo) {
  const grant = labEnabled(settings, 'flex') && catalogFlex(settings, route, info)
  // A provider can list support before it publishes prices.
  // Preserve existing quotes and let unknown prices stay unknown.
  if (grant && !flexTarget(route, info))
    info = {
      provider: grant.provider,
      supported: true,
      checkedAt: grant.verifiedAt ?? grant.officialAt,
    }
  const target = grant ? flexTarget(route, info) : undefined
  const matches = matchesFlex(route, preference)
  return {
    target,
    info,
    selected: matches && !!target,
    unavailable: matches && !target,
  }
}
