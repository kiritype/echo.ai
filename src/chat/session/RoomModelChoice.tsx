import { useEffect, useId, useRef, useState } from 'react'
import { Check, ChevronDown, Star } from 'lucide-react'
import { sameModel, selectModel, shareMemory } from '../../../shared/models/modelChoices.ts'
import type { ConnectedSettings, Role } from '../../../shared/models/modelRoutes.ts'
import type { ModelRef, Settings } from '../../../shared/types.ts'
import { t } from '../../i18n/index.ts'
import { roomChoices } from './roomModelEdits.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function ManageFavorites({
  manageFavorites,
  disabled,
}: Pick<RoomSettingsEditor, 'manageFavorites'> & { disabled?: boolean }) {
  return manageFavorites ? (
    <button
      type="button"
      className="secondary manage-favorites"
      onClick={manageFavorites}
      disabled={disabled}
    >
      <Star size={14} fill="currentColor" aria-hidden="true" />
      {t('model.favorites.manage')}
    </button>
  ) : (
    <small>{t('model.favorites.onDesktop')}</small>
  )
}

type Props = {
  settings: ConnectedSettings
  role: Role
  label: string
  assign: (next: Settings) => void
  allowShared?: boolean
}

export function RoomModelChoice({ settings: s, role, label, assign, allowShared }: Props) {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const listId = useId()
  const choices = roomChoices(s)
  const canShare = allowShared && role === 'memory'
  const available = !!choices.length || canShare
  const sharing = canShare && !s.separate
  const current = s[role]
  const connection = s.connections.find((c) => c.id === current.connectionId)
  const outside = !!current.model && !choices.some((ref) => sameModel(ref, current))
  const sharedLabel = t('model.picker.sameAsChat')
  const name = sharing ? sharedLabel : current.model || t('common.chooseModel')
  const subtitle = sharing
    ? ''
    : [connection?.name, outside && t('model.favorites.current')].filter(Boolean).join(' · ')

  // Closing an inline list on blur moves the next control between pointer down and click.
  useEffect(() => {
    if (!open) return
    function dismiss(event: MouseEvent | KeyboardEvent) {
      if ('key' in event && event.key !== 'Tab') return
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false)
    }
    document.addEventListener('click', dismiss, true)
    document.addEventListener('keyup', dismiss, true)
    return () => {
      document.removeEventListener('click', dismiss, true)
      document.removeEventListener('keyup', dismiss, true)
    }
  }, [open])

  function close() {
    trigger.current?.focus({ preventScroll: true })
    setOpen(false)
  }

  function option(ref?: ModelRef) {
    const active = ref ? !sharing && sameModel(ref, current) : sharing
    return (
      <button
        key={ref ? JSON.stringify([ref.connectionId, ref.model]) : 'shared'}
        type="button"
        aria-pressed={!!active}
        onClick={() => {
          close()
          if (!active) assign(ref ? selectModel(s, role, ref) : shareMemory(s, true))
        }}
      >
        <span>
          <b>{ref ? ref.model : sharedLabel}</b>
          {ref && <small>{s.connections.find((c) => c.id === ref.connectionId)?.name}</small>}
        </span>
        {active && <Check size={16} aria-hidden="true" />}
      </button>
    )
  }

  return (
    <div
      ref={root}
      className="room-choice"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
        if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
        e.preventDefault()
        const step = e.key === 'ArrowDown' ? 1 : -1
        const group = e.currentTarget
        setOpen(true)
        requestAnimationFrame(() => {
          const items = Array.from(group.querySelectorAll<HTMLButtonElement>('.room-choice-list button'))
          if (!items.length || !group.contains(document.activeElement)) return
          const i = items.findIndex((item) => item === document.activeElement)
          const start = step === 1 ? 0 : items.length - 1
          items[i < 0 ? start : (i + step + items.length) % items.length].focus()
        })
      }}
    >
      <button
        ref={trigger}
        type="button"
        disabled={!available}
        aria-label={[label, name, subtitle].filter(Boolean).join(' · ')}
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        className="room-choice-trigger"
        onClick={() => setOpen(!open)}
      >
        <span>
          <b>{name}</b>
          {subtitle && <small>{subtitle}</small>}
        </span>
        {available && <ChevronDown size={16} aria-hidden="true" />}
      </button>
      {!choices.length && role === 'chat' && <small role="status">{t('model.picker.noFavorites')}</small>}
      {open && available && (
        <div className="room-choice-list" id={listId} role="group" aria-label={label}>
          {canShare && option()}
          {choices.map(option)}
        </div>
      )}
    </div>
  )
}
