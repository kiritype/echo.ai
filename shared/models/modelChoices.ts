import { assign, activeModel, type ConnectedSettings, type Role } from './modelRoutes.ts'
import { chatDefaults } from '../defaults.ts'
import type { ModelConnection, ModelRef, ModelConfig } from '../types.ts'
import { limits, modelInfo, rememberBudgets } from './modelCatalog.ts'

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

export function selectModel(
  s: ConnectedSettings,
  role: Role,
  ref: ModelRef,
  source: 'selection' | 'typing' = 'selection',
): ConnectedSettings {
  const c = s.connections.find((c) => c.id === ref.connectionId)
  if (!c) throw new Error('삭제된 연결입니다. 모델을 다시 선택하세요.')
  const next = { ...assign(s[role], c), model: ref.model }
  if (!sameModel(s[role], ref)) {
    next.disableReasoning = false
    delete next.routerReasoning
    delete next.reasoningEffort
  }
  // While typing an ID the previous value can be just a prefix. Only remember complete selections.
  const change = { [role]: next, separate: role === 'memory' || s.separate }
  return switchAssignment(s, change, source === 'typing' ? (s.modelBudgets ?? []) : undefined)
}

export function shareMemory(s: ConnectedSettings, shared: boolean) {
  const memory = shared || s.memory.model ? s.memory : { ...s.chat }
  return switchAssignment(s, { memory, separate: !shared })
}

export function switchAssignment(
  s: ConnectedSettings,
  change: Partial<Pick<ConnectedSettings, 'chat' | 'memory' | 'separate'>>,
  stored = rememberBudgets(s),
): ConnectedSettings {
  const result = { ...s, ...change }
  result.modelBudgets = stored
  for (const slot of ['chat', 'memory'] as const) {
    const chosen = activeModel(result, slot)
    if (
      !chosen.model ||
      (sameModel(chosen, activeModel(s, slot)) && !(slot === 'memory' && !s.separate && result.separate))
    )
      continue
    const budget = stored.find((x) => x.role === slot && sameModel(x, chosen))
    const info = modelInfo(s, chosen)
    let output = chosen.maxTokens
    if (slot === 'chat' || result.separate) {
      const wanted = budget?.output ?? output
      output = Math.max(128, Math.min(wanted, limits(info, wanted).maxOutput ?? Infinity))
      result[slot] = { ...chosen, maxTokens: output }
    }
    const key = slot === 'chat' ? 'contextSize' : 'memorySize'
    const input = budget?.input ?? (slot === 'chat' ? chatDefaults.input : s.memorySize)
    result[key] = Math.max(1024, Math.min(input, limits(info, output).maxInput ?? Infinity))
  }
  return result
}

export function keyRequired(c: ModelConnection) {
  return !c.apiKey && (c.requiresKey || !['lmstudio', 'strata', 'custom', 'vertex'].includes(c.provider))
}

export function needKey(s: ConnectedSettings) {
  return s.connections.find(
    (c) => [s.chat.connectionId, activeModel(s, 'memory').connectionId].includes(c.id) && keyRequired(c),
  )
}
