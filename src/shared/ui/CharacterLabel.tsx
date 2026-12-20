import { characterNameKey, type Character } from '../../../shared/types.ts'
export { displayNames } from '../../../labs/namesakes/logic.ts'

type Person = Pick<Character, 'id' | 'name'>

// Check only the destination cast. Two independent library cards can share a name.
export function NamesakeNotice({
  people,
  name,
  id,
}: {
  people: readonly Person[]
  name: string
  id?: string
}) {
  const key = characterNameKey(name)
  if (!key || !people.some((c) => c.id !== id && characterNameKey(c.name) === key)) return null
  return (
    <small className="actor-warning" role="status">
      같은 이름의 인물이 있어 대화와 기억이 섞일 수 있습니다. 이름을 다르게 짓거나 전체 설정 → 실험실에서
      동명이인 구분을 켜세요.
    </small>
  )
}

// Keep the short identifier visible when a narrow list truncates a long name.
export function CharacterLabel({ name, label }: { name: string; label?: string }) {
  if (!name.trim()) return '이름 없음'
  if (!label || name === label) return name.trim()
  const title = label.trim()
  const at = title.lastIndexOf(' [')
  if (at < 0) return title
  return (
    <span className="namesake" title={title}>
      <bdi>{title.slice(0, at)}</bdi>
      <bdi>{title.slice(at)}</bdi>
    </span>
  )
}
