import { t, localizeMessage } from '../../i18n/index.ts'
import type { Character } from '../../../shared/types.ts'
import { cleanAliases, invalidAliases, speakerAliasesHint } from '../../../shared/chat/speakers.ts'

type PortableCharacter = Omit<Character, 'id' | 'avatar' | 'actorSource' | 'assets'>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Both directions use the same allowlist so a file carries only the character's text and behavior.
function portableList(input: unknown): PortableCharacter[] {
  if (!Array.isArray(input) || !input.length) {
    throw new Error(t('character.file.invalidRoot'))
  }
  return input.map((entry: unknown, index) => {
    const prefix = t('character.file.entryPrefix', index + 1)
    if (!isRecord(entry)) throw new Error(prefix + t('character.file.invalidEntry'))
    const {
      name = entry.title,
      group,
      description = entry.content,
      enabled = true,
      always = true,
      includeName,
      speakerAliases,
      keywords = [],
      scanTurns = 3,
      includeOpening = true,
    } = entry
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      throw new Error(prefix + t('character.file.invalidName'))
    }
    if (group !== undefined && (typeof group !== 'string' || group.trim().length > 40)) {
      throw new Error(prefix + t('character.file.invalidGroup'))
    }
    if (typeof description !== 'string' || description.length > 100000) {
      throw new Error(prefix + t('character.file.invalidDescription'))
    }
    const portable: Partial<PortableCharacter> = {}
    if (entry.portable === true) {
      const { role = '', expressionMode = 'auto' } = entry
      if (typeof role !== 'string' || role.length > 3000) {
        throw new Error(prefix + t('character.file.invalidRole'))
      }
      if (expressionMode !== 'auto' && expressionMode !== 'off') {
        throw new Error(prefix + t('character.file.invalidExpressions'))
      }
      Object.assign(portable, { portable: true, role, expressionMode })
    }
    if (typeof enabled !== 'boolean' || typeof always !== 'boolean' || typeof includeOpening !== 'boolean') {
      throw new Error(prefix + t('character.file.invalidFlags'))
    }
    if (includeName !== undefined && typeof includeName !== 'boolean') {
      throw new Error(prefix + t('character.file.invalidIncludeName'))
    }
    if (typeof scanTurns !== 'number' || !Number.isInteger(scanTurns) || scanTurns < 1 || scanTurns > 20) {
      throw new Error(prefix + t('character.file.invalidScanTurns'))
    }
    if (!Array.isArray(keywords)) throw new Error(prefix + t('character.file.invalidKeywords'))
    if (
      speakerAliases !== undefined &&
      (!Array.isArray(speakerAliases) ||
        speakerAliases.some((s) => typeof s !== 'string') ||
        invalidAliases(speakerAliases))
    )
      throw new Error(prefix + localizeMessage(speakerAliasesHint))
    const aliases = cleanAliases(speakerAliases)
    const words = keywords.map((word: unknown) => {
      if (typeof word !== 'string' || !word.trim() || word.trim().length > 100) {
        throw new Error(prefix + t('character.file.invalidKeyword'))
      }
      return word.trim()
    })
    return {
      ...portable,
      name: name.trim(),
      ...(group?.trim() ? { group: group.trim() } : {}),
      description,
      enabled,
      always,
      ...(includeName !== undefined && { includeName }),
      keywords: words,
      ...(aliases && { speakerAliases: aliases }),
      scanTurns,
      includeOpening,
    }
  })
}

export function parseCharacters(text: string, existing: Character[]): Character[] {
  let input: unknown
  try {
    input = JSON.parse(text.trim())
  } catch {
    throw new Error(t('character.file.invalidJson'))
  }
  if (isRecord(input)) input = 'characters' in input ? input.characters : input.lore
  const ids = new Set(existing.map((c) => c.id))
  return portableList(input).map((fields) => {
    const id = crypto.randomUUID()
    if (ids.has(id)) throw new Error(t('character.file.duplicateId'))
    ids.add(id)
    return { ...fields, id, avatar: '' }
  })
}

export function exportCharacters(characters: Character[]): string {
  return JSON.stringify(portableList(characters), null, 2)
}
