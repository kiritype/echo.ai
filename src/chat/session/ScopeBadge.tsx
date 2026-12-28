import { t } from '../../i18n/index.ts'
import './ScopeBadge.css'

const labels = {
  room: 'session.shortcuts.thisChat',
  shared: 'scope.shared',
  model: 'scope.modelDefault',
  inactive: 'scope.inactive',
  work: 'scope.work',
  workCopy: 'scope.workCopy',
  roomCopy: 'scope.roomCopy',
  default: 'common.default',
} as const

export type ScopeSource = keyof typeof labels

export function sourceLabel(source: ScopeSource) {
  return t(labels[source])
}

export function modelSource(active: boolean, saved: boolean): ScopeSource {
  return active ? 'room' : saved ? 'inactive' : 'model'
}

export function ScopeBadge({ source = 'room' }: { source?: ScopeSource }) {
  return (
    <span className="scope-source" data-scope-source={source}>
      {sourceLabel(source)}
    </span>
  )
}
