import { locale } from '../../i18n/index.ts'
import type { ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'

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
  change: (value: number) => void
}) {
  const percent = Math.min(100, (100 * (value - min)) / Math.max(1, max - min))
  const reading = display ?? value.toLocaleString(locale()) + (unit && ' ' + unit)
  return (
    <label className="sp-slider">
      <span>
        <span>
          {label}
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
  change,
}: {
  label: string
  hint?: string
  checked: boolean
  disabled?: boolean
  change: (value: boolean) => void
}) {
  return (
    <label className="sp-toggle">
      <span>
        {label}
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
  change,
}: {
  label: string
  value: string
  placeholder: string
  rows: number
  max?: number
  change: (value: string) => void
}) {
  return (
    <label className="sp-textbox">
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
