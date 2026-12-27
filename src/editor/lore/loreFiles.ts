import { t, localizeMessage } from '../../i18n/index.ts'
import type { Bot } from '../../../shared/types.ts'
import { loreDependencyIssue } from '../../../shared/works/lore.ts'
import { conditionalLoreSchema } from '../../../shared/works/conditionalLore.ts'

type Entry = Bot['lore'][number]

const clean = (values: string[]) => [...new Set(values.map((v) => v.trim()).filter(Boolean))]

export function loreIssue(title: string, keywords: string[]) {
  if (!title.trim() || title.trim().length > 100) return t('editor.loreFile.invalidTitle')
  if (keywords.some((k) => k.trim().length > 100)) return t('editor.validation.keywordTooLong')
}

function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export function parseLore(text: string): Bot['lore'] {
  let data: unknown
  try {
    data = JSON.parse(text.trim())
  } catch {
    throw new Error(t('editor.loreFile.invalidJson'))
  }
  const external = isObject(data) && !('lore' in data) && 'entries' in data
  if (isObject(data)) {
    data = external ? (isObject(data.entries) ? Object.values(data.entries) : data.entries) : data.lore
  }
  if (!Array.isArray(data) || !data.length) throw new Error(t('editor.loreFile.invalidRoot'))
  // Dependency references belong to the imported set, never to an existing entry in this work.
  const ids = new Map<string, string>()
  const items = data.map((entry: unknown, index) => {
    const prefix = t('editor.loreFile.entryPrefix', index + 1)
    if (!isObject(entry)) throw new Error(prefix + t('editor.loreFile.invalidEntry'))
    const keys = 'keywords' in entry ? entry.keywords : external ? (entry.keys ?? entry.key ?? []) : []
    if (!Array.isArray(keys) || keys.some((k) => typeof k !== 'string')) {
      throw new Error(prefix + t('editor.loreFile.invalidKeywords'))
    }
    const keywords = clean(keys)
    const title = external ? entry.title || entry.name || entry.comment || keywords[0] : entry.title
    if (typeof title !== 'string') throw new Error(prefix + t('editor.loreFile.titleRequired'))
    const issue = loreIssue(title, keywords)
    if (issue) throw new Error(prefix + issue)
    if (typeof entry.content !== 'string' || entry.content.length > 100000) {
      throw new Error(prefix + t('editor.loreFile.invalidContent'))
    }
    const conditional = conditionalLoreSchema.optional().safeParse(entry.conditional)
    if (!conditional.success || (conditional.data && (external || entry.content)))
      throw new Error(prefix + t('editor.loreFile.invalidConditional'))
    const always = 'always' in entry ? entry.always : external && 'constant' in entry ? entry.constant : false
    const enabled =
      'enabled' in entry
        ? entry.enabled
        : external && typeof entry.disable === 'boolean'
          ? !entry.disable
          : true
    if (typeof always !== 'boolean' || typeof enabled !== 'boolean') {
      throw new Error(prefix + t('editor.loreFile.invalidFlags'))
    }
    const id = crypto.randomUUID()
    if (!external && typeof entry.id === 'string') {
      if (ids.has(entry.id)) throw new Error(prefix + t('editor.loreFile.duplicateId'))
      ids.set(entry.id, id)
    }
    const { includeOpening, inverse, group, scanTurns, dependsOn } = external ? {} : entry
    if (includeOpening !== undefined && typeof includeOpening !== 'boolean')
      throw new Error(prefix + t('editor.loreFile.invalidIncludeOpening'))
    if (inverse !== undefined && typeof inverse !== 'boolean')
      throw new Error(prefix + t('editor.loreFile.invalidInverse'))
    if (group !== undefined && (typeof group !== 'string' || group.trim().length > 100))
      throw new Error(prefix + t('editor.loreFile.invalidGroup'))
    if (
      scanTurns !== undefined &&
      (typeof scanTurns !== 'number' || !Number.isInteger(scanTurns) || scanTurns < 1 || scanTurns > 20)
    )
      throw new Error(prefix + t('editor.loreFile.invalidRange'))
    if (
      dependsOn !== undefined &&
      (!Array.isArray(dependsOn) || dependsOn.some((v) => typeof v !== 'string'))
    )
      throw new Error(prefix + t('editor.loreFile.invalidDependencies'))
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
      if (!id) throw new Error(t('editor.loreFile.missingDependency', entry.title))
      return id
    })
  }
  const issue = loreDependencyIssue(items)
  if (issue) throw new Error(localizeMessage(issue))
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
