import type { Bot } from '../types.ts'
import type { SessionVariables, VariableLink } from '../chat/sessionVariables.ts'
import type { ConditionalLore } from './conditionalLore.ts'

type Lore = Bot['lore'][number]

export function assembleLore({ parts, order }: ConditionalLore) {
  return order.map(([id, start, size]) => parts[id].slice(start, start + size)).join('')
}

// For authoring, asset collection and plaintext exports only. Model input
// must instead evaluate each logical item using the room's current choices.
export function loreSource(entry: Lore) {
  return entry.conditional ? assembleLore(entry.conditional) : entry.content
}

// The room may disable a character without changing the stored work.
export function enabledLore(lore: Lore[], characters: Bot['characters']) {
  const enabled = new Set(characters.filter((c) => c.enabled !== false).map((c) => c.id))
  return lore.filter((item) => !item.characterId || enabled.has(item.characterId))
}

// Preserve the text and dependencies on deletion. Don't silently make the
// former profile a standalone lore item or bind it to a namesake.
export function releaseCharacterLore(lore: Lore[], characterId: string) {
  return lore.map((item) => {
    if (item.characterId !== characterId) return item
    const { characterId: removed, ...rest } = item
    return { ...rest, enabled: false }
  })
}

// Link by ID, not title. Walk iteratively so a long imported dependency chain
// can't overflow the stack during validation or preview.
function dependencies(lore: Lore[]) {
  const remaining = new Map<string, number>()
  const children = new Map<string, Lore[]>()
  for (const item of lore) {
    remaining.set(item.id, item.dependsOn?.length ?? 0)
    for (const id of item.dependsOn ?? []) {
      const list = children.get(id) ?? []
      list.push(item)
      children.set(id, list)
    }
  }
  return {
    remaining,
    release(id: string) {
      const ready: Lore[] = []
      for (const child of children.get(id) ?? []) {
        const count = remaining.get(child.id)! - 1
        remaining.set(child.id, count)
        if (!count) ready.push(child)
      }
      return ready
    },
  }
}

export function loreDependencyIssue(lore: Lore[]) {
  // Repeated names share one room control, so their definitions must agree.
  const definitions = new Map<string, string>()
  for (const entry of lore) {
    for (const v of entry.conditional?.variables ?? []) {
      const definition = JSON.stringify(v)
      if (definitions.has(v.name) && definitions.get(v.name) !== definition)
        return '같은 이름의 조건 변수에는 같은 설정을 사용하세요.'
      definitions.set(v.name, definition)
    }
  }
  if (definitions.size > 256) return '작품의 조건 변수는 256개까지 지원합니다.'
  const { remaining, release } = dependencies(lore)
  for (const item of lore) {
    if (!item.dependsOn?.length) continue
    if (item.dependsOn.some((id) => !remaining.has(id))) return '의존하는 로어북 항목을 찾을 수 없습니다.'
    if (new Set(item.dependsOn).size !== item.dependsOn.length) return '중복된 로어북 의존성이 있습니다.'
  }
  const ready = lore.filter((item) => !item.dependsOn?.length)
  for (const item of ready) for (const child of release(item.id)) ready.push(child)
  if (ready.length !== lore.length) return '로어북 의존성이 순환합니다. 연결을 확인하세요.'
}

// This lookup stays separate from a work's own conditional text and room overrides.
export function sessionLoreConditions(config?: SessionVariables) {
  if (!config?.links.length) return
  const values = new Map(config.variables.map(({ id, value }) => [id, value]))
  const gates = new Map<string, { mode: VariableLink['mode']; matched: boolean }>()
  for (const { loreId, mode, conditions } of config.links) {
    const matched =
      conditions.length > 0 &&
      conditions.every(({ variableId, op, value }) => {
        const actual = values.get(variableId)
        if (actual === undefined || typeof actual !== typeof value) return false
        if (op === 'eq') return actual === value
        if (op === 'ne') return actual !== value
        if (typeof actual !== 'number' || typeof value !== 'number') return false
        return op === 'gte' ? actual >= value : op === 'lt' && actual < value
      })
    gates.set(loreId, { mode, matched })
  }
  return gates
}

// A score of zero means no keyword matched. Only a successful insertion
// consumes a group slot or satisfies prerequisites for another entry.
export function selectLore(
  lore: Lore[],
  relevance: (item: Lore) => number,
  insert: (item: Lore, score: number) => boolean = () => true,
  skipped?: (item: Lore, reason: 'empty' | 'group' | 'dependency' | 'sessionCondition') => void,
  session?: ReturnType<typeof sessionLoreConditions>,
) {
  const originalScore = (item: Lore) => {
    if (item.always) return Infinity
    if (!item.keywords.some((key) => key.trim())) return 0
    const hit = relevance(item)
    return item.inverse ? (hit ? 0 : 1) : hit
  }
  const score = (item: Lore) => {
    if (!item.enabled) return 0
    const base = originalScore(item)
    const gate = session?.get(item.id)
    if (!gate || (gate.mode === 'add' && (base > 0 || item.inverse))) return base
    if (!gate.matched) {
      if (base > 0 || gate.mode === 'add') skipped?.(item, 'sessionCondition')
      return 0
    }
    // Rank a session-only match below ordinary and inverse triggers.
    return gate.mode === 'add' ? 0.75 : base
  }
  const ranked = lore
    .map((item, order) => ({ item, order, score: score(item) }))
    .filter(({ item, score }) => {
      if (!(score > 0)) return false
      if (item.content.trim()) return true
      skipped?.(item, 'empty')
      return false
    })
  const byId = new Map(ranked.map((r) => [r.item.id, r]))
  const { remaining, release } = dependencies(ranked.map((r) => r.item))
  const ready = ranked.filter((r) => !r.item.dependsOn?.length)
  const groups = new Set<string>()
  const active: string[] = []
  // The highest priority currently eligible item comes off the end first.
  const rank = (a: (typeof ranked)[number], b: (typeof ranked)[number]) =>
    a.score - b.score || b.order - a.order
  ready.sort(rank)
  while (ready.length) {
    const { item, score } = ready.pop()!
    const group = item.group?.trim()
    if (group && groups.has(group)) {
      skipped?.(item, 'group')
      continue
    }
    if (!insert(item, score)) continue
    if (group) groups.add(group)
    active.push(item.id)
    const unlocked = release(item.id)
    if (unlocked.length) {
      for (const child of unlocked) ready.push(byId.get(child.id)!)
      ready.sort(rank)
    }
  }
  // A missing or rejected prerequisite never released these candidates.
  if (skipped) for (const { item } of ranked) if (remaining.get(item.id)) skipped(item, 'dependency')
  return active
}
