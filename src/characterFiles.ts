import { characterNameKey, type Character } from '../shared.ts'

type PortableCharacter = Omit<Character, 'id' | 'avatar' | 'actorSource' | 'assets'>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Both directions use the same allowlist so a file carries only the character's text and behavior.
function portableList(input: unknown, existing: Character[]): PortableCharacter[] {
  if (!Array.isArray(input) || !input.length) {
    throw new Error('등장인물 배열 또는 characters 목록이 있는 JSON 파일을 선택하세요.')
  }
  const names = new Set(existing.map((character) => characterNameKey(character.name)))
  return input.map((entry: unknown, index) => {
    const prefix = `등장인물 ${index + 1}번째 항목 · `
    if (!isRecord(entry)) throw new Error(prefix + '이름과 설명이 있는 객체를 입력하세요.')
    const {
      name = entry.title,
      group,
      description = entry.content,
      enabled = true,
      always = true,
      keywords = [],
      scanTurns = 3,
      includeOpening = true,
    } = entry
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 100) {
      throw new Error(prefix + '이름을 1~100자로 입력하세요.')
    }
    const key = characterNameKey(name)
    if (names.has(key)) throw new Error(prefix + `‘${name.trim()}’ 이름이 중복됩니다. 이름을 바꿔 주세요.`)
    names.add(key)
    if (group !== undefined && (typeof group !== 'string' || group.trim().length > 40)) {
      throw new Error(prefix + '그룹 이름은 40자 이내의 문자열이어야 합니다.')
    }
    if (typeof description !== 'string' || description.length > 100000) {
      throw new Error(prefix + '설명(description)은 100,000자 이내의 문자열이어야 합니다.')
    }
    const portable: Partial<PortableCharacter> = {}
    if (entry.portable === true) {
      const { role = '', expressionMode = 'auto' } = entry
      if (typeof role !== 'string' || role.length > 3000) {
        throw new Error(prefix + '배역은 3,000자 이내의 문자열이어야 합니다.')
      }
      if (expressionMode !== 'auto' && expressionMode !== 'off') {
        throw new Error(prefix + '표정 이미지 설정을 확인하세요.')
      }
      Object.assign(portable, { portable: true, role, expressionMode })
    }
    if (typeof enabled !== 'boolean' || typeof always !== 'boolean' || typeof includeOpening !== 'boolean') {
      throw new Error(prefix + 'enabled, always, includeOpening에는 true 또는 false를 사용하세요.')
    }
    if (typeof scanTurns !== 'number' || !Number.isInteger(scanTurns) || scanTurns < 1 || scanTurns > 20) {
      throw new Error(prefix + '탐색 범위(scanTurns)에 1~20 사이의 정수를 입력하세요.')
    }
    if (!Array.isArray(keywords)) throw new Error(prefix + '키워드(keywords)는 문자열 배열이어야 합니다.')
    const words = keywords.map((word: unknown) => {
      if (typeof word !== 'string' || !word.trim() || word.trim().length > 100) {
        throw new Error(prefix + '키워드는 각각 1~100자의 문자열이어야 합니다.')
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
      keywords: words,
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
    throw new Error('등장인물 JSON 파일의 문법을 확인하세요.')
  }
  if (isRecord(input)) input = 'characters' in input ? input.characters : input.lore
  return portableList(input, existing).map((fields) => ({ ...fields, id: crypto.randomUUID(), avatar: '' }))
}

export function exportCharacters(characters: Character[]): string {
  return JSON.stringify(portableList(characters, []), null, 2)
}
