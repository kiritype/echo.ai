import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { t } from '../../i18n/index.ts'

export function ModelUnavailable({
  label,
  target,
  children,
}: {
  label: string
  target?: 'tier' | 'searchChat' | 'reasoning' | 'cache'
  children: ReactNode
}) {
  return (
    <details
      className="sp-section model-unavailable"
      data-scope-target={target}
      data-option={target}
      tabIndex={-1}
    >
      <summary>
        <strong>{label}</strong>
        <small>{t('scope.unsupported')}</small>
        <ChevronDown size={14} />
      </summary>
      <div className="sp-stack">{children}</div>
    </details>
  )
}
