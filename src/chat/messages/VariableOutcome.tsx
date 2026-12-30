import type { VariableResult } from '../../../shared/chat/sessionVariables.ts'
import { t } from '../../i18n/index.ts'
import './variable-outcome.css'

// These are literal snapshots, never rich text or live templates.
export function VariableOutcome({ result }: { result?: VariableResult }) {
  if (!result) return null
  const { changes, warning, display } = result
  if (!changes.length && !warning && !display) return null
  return (
    <div className="variable-outcome">
      {display && <div>{display}</div>}
      {warning && <div>{t(`variables.warning.${warning}`)}</div>}
      {!!changes.length && (
        <>
          <strong>{t('variables.changes')}</strong>
          {changes.map(({ variableId, label, before, after, unit, reason, action }) => (
            <div key={variableId}>
              {label} {String(before)} → {String(after)}
              {action !== 'delete' && unit}
              {action && <span> · {t(`common.${action}`)}</span>}
              {reason && <span> · {reason}</span>}
            </div>
          ))}
        </>
      )}
    </div>
  )
}
