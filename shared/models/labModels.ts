import type { Settings } from '../types.ts'
import { catalogModelId } from './modelCatalog.ts'
import { appliedFeatures, featureProvider } from './reference.ts'
import type { LabEvidence } from './labEvidence.ts'

type Match = { id: string; name: string; receipt?: LabEvidence }

export function labModelList(
  settings: Settings,
  feature: LabEvidence['feature'],
  evidence: LabEvidence[] = [],
  saved: Settings = settings,
) {
  const catalog = appliedFeatures(settings.featureCatalog)
  const connections = new Map(settings.connections?.map((c) => [c.id, c]))
  const savedById = new Map(saved.connections?.map((c) => [c.id, c]))
  const names = new Map<string, string[]>()
  for (const { id, name } of connections.values()) {
    const ids = names.get(name) ?? []
    ids.push(id)
    names.set(name, ids)
  }
  // Keep both the provider and connection. A denial or receipt belongs to just one connection.
  const matches = new Map<string, Map<string, Match | false>>()
  function remember(id: string, model: string, receipt?: LabEvidence, denied = false) {
    const connection = connections.get(id)
    if (!connection) return
    const provider = featureProvider(connection)
    if (!provider || (receipt && receipt.provider !== provider)) return
    const key = provider + ':' + catalogModelId({ provider: connection.provider, model })
    const group = matches.get(key) ?? new Map<string, Match | false>()
    matches.set(key, group)
    if (group.get(id) === false) return
    const ids = names.get(connection.name)!
    const name = ids.length > 1 ? connection.name + ' · ' + (ids.indexOf(id) + 1) : connection.name
    group.set(id, denied ? false : { id, name, receipt })
  }
  for (const entry of settings.modelCatalog ?? []) {
    const flex = entry.info.flex
    const denied =
      feature === 'flex' &&
      !!flex &&
      !flex.supported &&
      flex.provider === connections.get(entry.connectionId)?.provider
    remember(entry.connectionId, entry.model, undefined, denied)
  }
  for (const route of [settings.chat, settings.memory]) {
    if (!route?.model || !route.connectionId) continue
    const c = connections.get(route.connectionId)
    if (c && c.provider === route.provider && c.baseUrl === route.baseUrl) remember(c.id, route.model)
  }
  for (const row of evidence) {
    if (row.feature !== feature) continue
    const before = savedById.get(row.connectionId)
    const after = connections.get(row.connectionId)
    if (
      before &&
      after &&
      before.provider === after.provider &&
      before.baseUrl === after.baseUrl &&
      before.routeId === after.routeId
    )
      remember(row.connectionId, row.model, row)
  }

  const grants =
    feature === 'flex'
      ? catalog.flex
      : catalog.cacheOptimization.map((row) => ({ ...row, provider: 'vertex' as const }))
  const models = grants.flatMap(({ provider, model }) => {
    const group = matches.get(provider + ':' + model)
    const routes = group ? Array.from(group.values()).filter((match) => match !== false) : []
    const success = routes.some((route) => route.receipt)
    return group && !routes.length ? [] : [{ provider, model, routes, success }]
  })
  const confirmed = models.filter((row) => row.success).length
  models.sort(
    (a, b) => Number(b.success) - Number(a.success) || Number(!!b.routes.length) - Number(!!a.routes.length),
  )
  return { asOf: catalog.asOf, models, confirmed }
}
