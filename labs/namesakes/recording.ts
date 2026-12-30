import { characterNameKey as normalize, type Character, type Turn } from '../../shared/types.ts'
import type { RecordingOwners } from '../../shared/characters/namesakeMemory.ts'

type Hint = { name: string; aliases: string[]; turn?: number }

const instruction =
  '동명이인은 해당 턴의 namesakes에서 직업·별칭(aliases)이 일치하는 name을 대괄호까지 그대로 subject, characters, 관계에 쓰세요. 해당 턴에 등장하지 않거나 누구인지 모호한 인물은 생략하세요.'

// Collect evidence only for the input pairs that actually fit the request.
// The same owners map is later used to validate the recorder's response.
export function namesakeRecording(
  characters: readonly Character[],
  labels: ReadonlyMap<string, string>,
  owners: RecordingOwners,
) {
  // Disabled namesakes can have older labelled facts but cannot claim a turn.
  const sharedNames = new Map<string, string>()
  const active: Character[] = []
  for (const c of characters) {
    const label = labels.get(c.id)!
    if (label === c.name) continue
    sharedNames.set(label, normalize(c.name))
    if (c.enabled !== false) active.push(c)
  }
  if (!active.length) return

  const hints: Hint[] = []
  function collect(
    data: { turns: readonly Turn[]; pairCount: number },
    links: ReadonlyMap<string, string[]>,
    matches: (text: string, key: string) => boolean,
    append: (items: Hint[], hint: Hint) => boolean,
  ) {
    let pair = 0
    for (const [i, turn] of data.turns.entries()) {
      if (turn.role !== 'user') continue
      pair++
      const lines = [normalize(turn.content), normalize(data.turns[i + 1]?.content ?? '')]
      const candidates = new Map<string, Map<string, string | null>>()
      for (const c of active) {
        const name = normalize(c.name)
        const label = labels.get(c.id)!
        const choices = candidates.get(name) ?? new Map<string, string | null>()
        candidates.set(name, choices)
        function claim(key: string) {
          choices.set(key, choices.has(key) && choices.get(key) !== label ? null : label)
        }
        // Scene triggers are not identities. Only trust a role immediately
        // before the name ("사진사 도현"), or a literal participant label.
        const legacy = links.get(c.id) ?? (c.includeName === undefined ? c.keywords : undefined)
        const aliases = [...new Set(legacy ?? c.keywords ?? [])].filter((word) => {
          const key = normalize(word)
          if (!key || key === name) return false
          const role = lines.some((line) => matches(line, key + ' ' + name))
          if (role) claim(key)
          return role || (!!legacy && lines.some((line) => matches(line, key)))
        })
        if (lines.some((line) => matches(line, normalize(label)))) claim(normalize(label))
        if (aliases.length) append(hints, { name: label, aliases, ...(data.pairCount > 1 && { turn: pair }) })
      }
      const selected = new Map<string, string[]>()
      for (const [name, choices] of candidates)
        selected.set(
          name,
          [...new Set(choices.values())].filter((v) => v !== null),
        )
      if (data.turns[i + 1]?.role === 'assistant') owners.set(pair, selected)
    }
  }

  function unconfirmed(label: string) {
    const name = sharedNames.get(label)
    if (name === undefined || !owners.size) return false
    for (const pair of owners.values()) if (pair.get(name)?.includes(label)) return false
    return true
  }
  return { instruction, hints, collect, unconfirmed }
}
