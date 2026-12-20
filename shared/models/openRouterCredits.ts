import type { Settings } from '../types.ts'
import { connectedSettings, type Role } from './modelRoutes.ts'

export type RouterReading =
  { balanceUsd: number; grantUsd?: number; checkedAt: number } | { error: 'auth' | 'unavailable' }

export type RouterCredit = { connectionId: string } & RouterReading

// Works with both saved credentials and the masked copy sent to the browser.
// A shared connection is shown once, even when assigned to two different models.
export function routerTargets(settings: Settings) {
  const saved = connectedSettings(settings)
  const targets: { connectionId: string; name: string; role: Role }[] = []
  for (const role of ['chat', 'memory'] as const) {
    if (role === 'memory' && !saved.separate) continue
    const { provider, model, connectionId, apiKey, baseUrl } = saved[role]
    if (provider !== 'openrouter' || !model.trim() || !apiKey.trim()) continue
    const connection = saved.connections.find((item) => item.id === connectionId)
    if (
      !connection ||
      connection.provider !== provider ||
      connection.baseUrl !== baseUrl ||
      connection.apiKey !== apiKey
    )
      continue
    if (!targets.some((item) => item.connectionId === connectionId))
      targets.push({ connectionId: connection.id, name: connection.name, role })
  }
  return targets
}
