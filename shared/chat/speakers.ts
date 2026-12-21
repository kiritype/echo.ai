import { characterNameKey, type Bot, type Prefs } from '../types.ts'

export const speakerFormats = ['**NPC |**', '<<NPC>>'] as const
export const speakerFormatHint = '이름 자리에 NPC를 한 번 넣고 그 뒤에 구분 기호를 붙여 주세요.'
export const speakerAliasesHint = '별칭은 각각 100자 이내로 최대 50개까지 입력하세요.'

// A literal template, never a user-supplied regular expression. The closing
// delimiter lets us stop at the end of a name even when the line is streaming.
export function isSpeakerFormat(format: string) {
  if (!format) return true
  const parts = format.split('NPC')
  return format.length <= 64 && !/[\r\n\t]/.test(format) && parts.length === 2 && !!parts[1].trim()
}

export function cleanAliases(values?: string[]) {
  if (!values) return
  const aliases = [...new Set(values.map((s) => s.trim()).filter(Boolean))]
  return aliases.length ? aliases : undefined
}

export function invalidAliases(values?: string[]) {
  const aliases = cleanAliases(values)
  return !!aliases && (aliases.length > 50 || aliases.some((s) => s.length > 100 || /[\r\n]/.test(s)))
}

// The caller supplies the work and room cast together. Disabled names still
// count as collisions, so switching characters off cannot reassign old lines.
export function speakerDisplay(
  bot: Bot,
  prefs: Pick<Prefs, 'speakerFormat' | 'disabledCharacterIds' | 'userName'>,
) {
  const format = prefs.speakerFormat ?? bot.speakerFormat
  if (!format || !isSpeakerFormat(format)) return
  const off = new Set(prefs.disabledCharacterIds)
  const portraits = new Map<string, string>([[characterNameKey(prefs.userName), '']])
  for (const person of bot.characters) {
    const avatar = person.enabled === false || off.has(person.id) ? '' : person.avatar
    const names = new Set([person.name, ...(person.speakerAliases ?? [])].map(characterNameKey))
    for (const name of names) {
      if (name) portraits.set(name, portraits.has(name) ? '' : avatar)
    }
  }
  return { format, portrait: (label: string) => portraits.get(characterNameKey(label)) ?? '' }
}

export type SpeakerDisplay = ReturnType<typeof speakerDisplay>
