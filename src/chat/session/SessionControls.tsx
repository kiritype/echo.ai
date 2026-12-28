import { locale } from '../../i18n/index.ts'
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { ScopeBadge, type ScopeSource } from './ScopeBadge.tsx'

export function Slider({
  label,
  value,
  min = 0,
  max,
  step = 1,
  unit = '',
  display,
  detail,
  disabled,
  description,
  target,
  source,
  change,
}: {
  label: string
  value: number
  min?: number
  max: number
  step?: number
  unit?: string
  display?: string
  detail?: string
  disabled?: boolean
  description?: string
  target?: string
  source?: ScopeSource
  change: (value: number) => void
}) {
  const percent = Math.min(100, (100 * (value - min)) / Math.max(1, max - min))
  const reading = display ?? value.toLocaleString(locale()) + (unit && ' ' + unit)
  return (
    <label className="sp-slider" data-scope-target={target}>
      <span>
        <span>
          {label}
          {source && <ScopeBadge source={source} />}
          {detail && <small>{detail}</small>}
        </span>
        <output>{reading}</output>
      </span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={reading}
        aria-describedby={description}
        disabled={disabled}
        min={min}
        max={max}
        step={step}
        value={value}
        style={{
          background: `linear-gradient(to right, var(--accent) ${percent}%, var(--line) ${percent}%)`,
        }}
        onChange={(e) => change(e.target.valueAsNumber)}
      />
    </label>
  )
}

export function Toggle({
  label,
  hint,
  checked,
  disabled,
  target,
  source,
  change,
}: {
  label: string
  hint?: string
  checked: boolean
  disabled?: boolean
  target?: string
  source?: ScopeSource
  change: (value: boolean) => void
}) {
  return (
    <label className="sp-toggle" data-scope-target={target}>
      <span>
        {label}
        {source && <ScopeBadge source={source} />}
        {hint && <small>{hint}</small>}
      </span>
      <input
        type="checkbox"
        role="switch"
        aria-label={label}
        checked={checked}
        disabled={disabled}
        onChange={(e) => change(e.target.checked)}
      />
      <span aria-hidden="true" />
    </label>
  )
}

export function TextBox({
  label,
  value,
  placeholder,
  rows,
  max = 100000,
  target,
  change,
}: {
  label: string
  value: string
  placeholder: string
  rows: number
  max?: number
  target?: string
  change: (value: string) => void
}) {
  return (
    <label className="sp-textbox" data-scope-target={target}>
      <textarea
        aria-label={label}
        rows={rows}
        maxLength={max}
        placeholder={placeholder}
        value={value}
        onChange={(e) => change(e.target.value)}
      />
      <small>
        {value.length.toLocaleString(locale())} / {max.toLocaleString(locale())}
      </small>
    </label>
  )
}

export function Disclosure({
  title,
  children,
  icon,
  expanded = false,
  value,
}: {
  title: string
  children: ReactNode
  icon?: ReactNode
  expanded?: boolean
  value?: string
}) {
  return (
    <details open={expanded} className="sp-section">
      <summary>
        {icon}
        <strong>{title}</strong>
        {value && <small>{value}</small>}
        <ChevronDown size={14} />
      </summary>
      <div className="sp-stack">{children}</div>
    </details>
  )
}
