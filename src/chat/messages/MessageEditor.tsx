import { t } from '../../i18n/index.ts'
import { useLayoutEffect, useRef, useState } from 'react'
import { errorText } from '../../shared/api/api.ts'
import type { MessageEdit } from './MessageList.tsx'
import type { EditLocation } from './readingPosition.ts'
import './transcript.css'

type Props = {
  edit: MessageEdit
  busy: boolean
  stale: boolean
  onDirty?: (dirty: boolean) => void
  onSaving?: (saving: boolean) => void
  save: (content: string) => Promise<boolean>
  close: (location?: EditLocation) => void
}

function fit(field: HTMLTextAreaElement) {
  const top = field.scrollTop
  field.style.height = '0'
  field.style.height = field.scrollHeight + 2 + 'px'
  field.scrollTop = top
}

// Measure wrapped lines up to the cursor without touching the live selection.
function centerCursor(field: HTMLTextAreaElement) {
  const copy = field.cloneNode(false) as HTMLTextAreaElement
  copy.setAttribute('aria-hidden', 'true')
  copy.style.cssText = `position:absolute;visibility:hidden;height:0;min-height:0;width:${field.offsetWidth}px`
  copy.value = field.value.slice(0, field.selectionStart)
  field.after(copy)
  field.scrollTop = copy.scrollHeight - field.clientHeight / 2
  copy.remove()
}

export function MessageEditor({ edit, busy, stale, save, close, onDirty, onSaving }: Props) {
  const dialog = useRef<HTMLDialogElement>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const composing = useRef(false)
  const [content, setContent] = useState(edit.content)
  const [saving, setSaving] = useState(false)
  const [error, warn] = useState('')
  const current = content.replace(/\r\n?/g, '\n').trim()
  const changed = current !== edit.content.replace(/\r\n?/g, '\n').trim()

  useLayoutEffect(() => {
    onDirty?.(changed)
    return () => onDirty?.(false)
  }, [changed, onDirty])
  useLayoutEffect(() => {
    onSaving?.(saving)
    return () => onSaving?.(false)
  }, [saving, onSaving])

  useLayoutEffect(() => {
    const el = dialog.current!
    const field = area.current!
    const viewport = window.visualViewport
    function resize() {
      el.style.setProperty('--edit-height', (viewport?.height ?? window.innerHeight) + 'px')
      el.style.setProperty('--edit-top', (viewport?.offsetTop ?? 0) + 'px')
      fit(field)
      if (document.activeElement === field && !composing.current) centerCursor(field)
    }
    el.showModal()
    field.focus({ preventScroll: true })
    field.setSelectionRange(edit.offset, edit.offset)
    resize()
    viewport?.addEventListener('resize', resize)
    viewport?.addEventListener('scroll', resize)
    window.addEventListener('resize', resize)
    return () => {
      viewport?.removeEventListener('resize', resize)
      viewport?.removeEventListener('scroll', resize)
      window.removeEventListener('resize', resize)
      el.close()
    }
  }, [edit.offset])
  function cancel() {
    if (saving || composing.current) return
    if (changed && !confirm(t('chat.confirmDiscardMessage'))) return
    const offset = area.current!.selectionStart
    // Unchanged selection restores the exact pre-edit viewport.
    if (offset === edit.offset || stale) close()
    else close({ pos: edit.pos, content: edit.content, offset: Math.min(offset, edit.content.length) })
  }
  async function submit() {
    if (saving || busy || stale || composing.current || !changed || !current) return
    const field = area.current!
    const offset = field.selectionStart
    const top = field.scrollTop
    setSaving(true)
    warn('')
    try {
      if (await save(field.value)) {
        close({ pos: edit.pos, content: field.value, offset })
        return
      }
    } catch (e) {
      warn(errorText(e))
    }
    setSaving(false)
    field.focus({ preventScroll: true })
    field.scrollTop = top
  }
  return (
    <dialog
      ref={dialog}
      className="message-editor"
      aria-label={t('chat.editMessage')}
      onCancel={(e) => {
        e.preventDefault()
        cancel()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && (composing.current || e.nativeEvent.isComposing)) e.preventDefault()
      }}
    >
      <strong>{t('chat.editMessage')}</strong>
      <textarea
        ref={area}
        aria-label={t('chat.messageSource')}
        value={content}
        readOnly={saving}
        onCompositionStart={() => (composing.current = true)}
        onCompositionEnd={() => (composing.current = false)}
        onChange={(e) => {
          setContent(e.currentTarget.value)
          fit(e.currentTarget)
        }}
      />
      {(stale || error) && (
        <div className="error" role="alert">
          {stale ? t('chat.messageEditConflict') : error}
        </div>
      )}
      <div className="row">
        <button className="secondary" disabled={saving} onClick={cancel}>
          {t('common.cancel')}
        </button>
        <button
          className="primary"
          disabled={saving || busy || stale || !changed || !current}
          onClick={submit}
        >
          {saving ? t('common.saving') : t('common.save')}
        </button>
      </div>
    </dialog>
  )
}
