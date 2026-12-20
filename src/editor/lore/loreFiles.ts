import type { Bot } from '../../../shared/types.ts'
import { loreDependencyIssue } from '../../../shared/works/lore.ts'
import { conditionalLoreSchema } from '../../../shared/works/conditionalLore.ts'

type Entry = Bot['lore'][number]

const clean = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))]

export function loreIssue(title: string, keywords: string[]) {
  if (!title.trim() || title.trim().length > 100) return '항목 제목을 1~100자로 입력하세요.'
  if (keywords.some((k) => k.trim().length > 100)) return '키워드는 각각 100자 이내로 입력하세요.'
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseLore(text: string): Bot['lore'] {
  let data: unknown
  try {
    data = JSON.parse(text.trim())
  } catch {
    throw new Error('로어북 JSON 파일의 문법을 확인하세요.')
  }
  const external = isObject(data) && !('lore' in data) && 'entries' in data
  if (isObject(data)) {
    data = external ? (isObject(data.entries) ? Object.values(data.entries) : data.entries) : data.lore
  }
  if (!Array.isArray(data) || !data.length)
    throw new Error('항목 배열 또는 lore, entries 목록이 있는 JSON 파일을 선택하세요.')
  // Dependency references belong to the imported set, never to an existing entry in this work.
  const ids = new Map<string, string>()
  const items = data.map((entry: unknown, index) => {
    const prefix = `로어북 ${index + 1}번째 항목 · `
    if (!isObject(entry)) throw new Error(prefix + '항목 형식을 확인하세요.')
    const keys = 'keywords' in entry ? entry.keywords : external ? (entry.keys ?? entry.key ?? []) : []
    if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) {
      throw new Error(prefix + 'keywords는 문자열 배열이어야 합니다.')
    }
    const keywords = clean(keys)
    const title = external ? entry.title || entry.name || entry.comment || keywords[0] : entry.title
    if (typeof title !== 'string') throw new Error(prefix + '제목이 필요합니다.')
    const issue = loreIssue(title, keywords)
    if (issue) throw new Error(prefix + issue)
    if (typeof entry.content !== 'string' || entry.content.length > 100000) {
      throw new Error(prefix + 'content에 100,000자 이내의 텍스트를 넣어 주세요.')
    }
    const conditional = conditionalLoreSchema.optional().safeParse(entry.conditional)
    if (!conditional.success || (conditional.data && (external || entry.content)))
      throw new Error(prefix + '조건부 로어는 Echo 형식에서 content를 비우고 조각, 순서표와 변수를 지정하세요.')
    const always = 'always' in entry ? entry.always : external && 'constant' in entry ? entry.constant : false
    const enabled =
      'enabled' in entry
        ? entry.enabled
        : external && typeof entry.disable === 'boolean'
          ? !entry.disable
          : true
    if (typeof always !== 'boolean' || typeof enabled !== 'boolean') {
      throw new Error(prefix + 'enabled와 always에는 true 또는 false를 사용하세요.')
    }
    const id = crypto.randomUUID()
    if (!external && typeof entry.id === 'string') {
      if (ids.has(entry.id)) throw new Error(prefix + '항목 ID가 중복됩니다.')
      ids.set(entry.id, id)
    }
    const { includeOpening, inverse, group, scanTurns, dependsOn } = external ? {} : entry
    if (includeOpening !== undefined && typeof includeOpening !== 'boolean')
      throw new Error(prefix + 'includeOpening에는 true 또는 false를 사용하세요.')
    if (inverse !== undefined && typeof inverse !== 'boolean')
      throw new Error(prefix + 'inverse에는 true 또는 false를 사용하세요.')
    if (group !== undefined && (typeof group !== 'string' || group.trim().length > 100))
      throw new Error(prefix + '그룹 이름은 100자 이내로 입력하세요.')
    if (
      scanTurns !== undefined &&
      (typeof scanTurns !== 'number' || !Number.isInteger(scanTurns) || scanTurns < 1 || scanTurns > 20)
    )
      throw new Error(prefix + '활성화 키 검색 범위에는 1~20 사이의 정수를 사용하세요.')
    if (
      dependsOn !== undefined &&
      (!Array.isArray(dependsOn) || dependsOn.some((v) => typeof v !== 'string'))
    )
      throw new Error(prefix + 'dependsOn에는 항목 ID 배열을 사용하세요.')
    return {
      id,
      includeOpening,
      inverse,
      group: group?.trim() || undefined,
      scanTurns,
      dependsOn,
      title: title.trim(),
      keywords,
      content: entry.content,
      ...(conditional.data && { conditional: conditional.data }),
      always,
      // A raw work export can contain IDs that belong to a different cast.
      enabled: !external && entry.characterId ? false : enabled,
    }
  })
  for (const entry of items) {
    entry.dependsOn = entry.dependsOn?.map((ref: string) => {
      const id = ids.get(ref)
      if (!id) throw new Error('‘' + entry.title + '’이 의존하는 항목이 파일에 없습니다.')
      return id
    })
  }
  const issue = loreDependencyIssue(items)
  if (issue) throw new Error(issue)
  return items
}

export function cleanLore(entry: Entry): Entry {
  return {
    ...entry,
    title: entry.title.trim(),
    keywords: clean(entry.keywords),
    group: entry.group?.trim() || undefined,
  }
}

export function exportLoreJSON(items: Bot['lore']) {
  const ids = new Map(items.map((entry, index) => [entry.id, String(index + 1)]))
  const linked = items.some((entry) => entry.dependsOn?.length)
  return JSON.stringify(
    items.map((entry) => {
      const { id, dependsOn, characterId, ...fields } = cleanLore(entry)
      // Standalone files cannot retain an on/off gate from the original work.
      if (characterId) fields.enabled = false
      return linked
        ? { ...fields, id: ids.get(id), dependsOn: dependsOn?.map((ref) => ids.get(ref)) }
        : fields
    }),
    null,
    2,
  )
}
