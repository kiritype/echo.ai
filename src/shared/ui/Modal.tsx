import { t } from '../../i18n/index.ts'
import { useRef, useEffect, type ReactNode } from 'react'
import { X } from 'lucide-react'
export function Modal({
  title,
  width = 590,
  close,
  children,
}: {
  title: string
  width?: number
  close: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    el.showModal()
    return () => el.close()
  }, [])
  return (
    <dialog
      ref={ref}
      style={{ width }}
      onCancel={(e) => {
        e.preventDefault()
        // A nested dialog rendered through a portal can bubble cancel to its parent.
        e.stopPropagation()
        close()
      }}
      aria-label={title}
    >
      <div className="dialog-head row">
        <h2>{title}</h2>
        <button aria-label={t('common.close')} className="icon" onClick={close}>
          <X size={19} />
        </button>
      </div>
      <div className="dialog-content">{children}</div>
    </dialog>
  )
}
