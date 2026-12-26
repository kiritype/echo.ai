import { t } from '../../i18n/index.ts'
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
      {t('library.namesakeWarning')}
    </small>
  )
}

// Keep the short identifier visible when a narrow list truncates a long name.
export function CharacterLabel({ name, label }: { name: string; label?: string }) {
  if (!name.trim()) return t('common.unnamed')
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
