import { assign, activeModel, type ConnectedSettings, type Role } from './modelRoutes.ts'
import type { ModelConnection, ModelRef, ModelConfig } from './shared.ts'

export function sameModel(
  a: Pick<ModelConfig, 'connectionId' | 'model'>,
  b: Pick<ModelConfig, 'connectionId' | 'model'>,
) {
  return a.connectionId === b.connectionId && a.model === b.model
}

export function uniqueChoices(connections: ModelConnection[], ...groups: ModelRef[][]) {
  const ids = new Set(connections.map((c) => c.id))
  const seen = new Set<string>()
  return groups.flat().filter((ref) => {
    const key = JSON.stringify([ref.connectionId, ref.model])
    if (!ref.model || !ids.has(ref.connectionId) || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

export function modelRef(cfg: ModelConfig): ModelRef[] {
  return cfg.connectionId && cfg.model ? [{ connectionId: cfg.connectionId, model: cfg.model }] : []
}

export function selectModel(s: ConnectedSettings, role: Role, ref: ModelRef): ConnectedSettings {
  const c = s.connections.find((c) => c.id === ref.connectionId)
  if (!c) throw new Error('삭제된 연결입니다. 모델을 다시 선택하세요.')
  const next = { ...assign(s[role], c), model: ref.model }
  if (!sameModel(s[role], ref)) {
    next.disableReasoning = false
    delete next.routerReasoning
  }
  return { ...s, [role]: next, separate: role === 'memory' || s.separate }
}

export function keyRequired(c: ModelConnection) {
  return !c.apiKey && (c.requiresKey || !['lmstudio', 'strata', 'custom', 'vertex'].includes(c.provider))
}

export function needKey(s: ConnectedSettings) {
  return s.connections.find(
    (c) => [s.chat.connectionId, activeModel(s, 'memory').connectionId].includes(c.id) && keyRequired(c),
  )
}
