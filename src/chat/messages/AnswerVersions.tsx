import { useEffect, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, GitBranch, History } from 'lucide-react'
import type { AnswerPreview, Room } from '../../../shared/types.ts'
import { localImageUrl } from '../../../shared/works/gallery.ts'
import { t, locale } from '../../i18n/index.ts'
import { ConflictError, errorText, request } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import './answer-versions.css'

export type VersionTarget = { answerId: string; ordinal: number }

function Pager({
  ordinal,
  total,
  show,
  locked,
  inspect,
}: {
  ordinal: number
  total: number
  show: (value: number) => void
  locked?: boolean
  inspect?: () => void
}) {
  const count = ordinal + ' / ' + total
  return (
    <div className="answer-pager" role="group" aria-label={t('chat.versions.title')}>
      <button
        className="icon"
        type="button"
        aria-label={t('chat.versions.previous')}
        onClick={() => show(ordinal - 1)}
        disabled={locked || ordinal <= 1}
      >
        <ChevronLeft size={17} />
      </button>
      {inspect ? (
        <button className="answer-number" type="button" onClick={inspect} title={t('chat.versions.title')}>
          {count}
        </button>
      ) : (
        <strong aria-live="polite">{count}</strong>
      )}
      <button
        className="icon"
        type="button"
        aria-label={t('chat.versions.next')}
        onClick={() => show(ordinal + 1)}
        disabled={locked || ordinal >= total}
      >
        <ChevronRight size={17} />
      </button>
    </div>
  )
}

export function VersionControls({
  room,
  answerId,
  open,
  retrying,
}: {
  room: Room
  answerId: string
  open: (target: VersionTarget) => void
  retrying?: boolean
}) {
  const current = room.answerVersions?.[answerId]
  const show = (ordinal: number) => open({ answerId, ordinal })
  if (retrying)
    return (
      <button type="button" className="secondary answer-prior" onClick={() => show(current?.ordinal ?? 1)}>
        <History size={15} />
        {t('chat.versions.prior')}
      </button>
    )
  if (!current || current.total < 2) return null
  return (
    <div className="answer-version-line">
      <Pager {...current} show={show} inspect={() => show(current.ordinal)} />
      <small>{t('chat.versions.current')}</small>
    </div>
  )
}

export function VersionDialog({
  room,
  target,
  locked,
  close,
  apply,
  branch,
  refresh,
}: {
  room: Room
  target: VersionTarget
  locked: boolean
  close: () => void
  apply: (room: Room) => void
  branch: (room: Room) => void
  refresh: () => Promise<Room>
}) {
  const path = 'rooms/' + room.id
  const detail = path + '/answers/' + target.answerId
  const [ordinal, show] = useState(target.ordinal)
  const [preview, setPreview] = useState<AnswerPreview>()
  const [error, fail] = useState('')
  const [saving, save] = useState(false)
  const submitting = useRef(false)
  const text = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const controller = new AbortController()
    fail('')
    request<AnswerPreview>(detail + '/versions?ordinal=' + ordinal, undefined, controller.signal)
      .then((result) => {
        if (controller.signal.aborted) return
        setPreview(result)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail(errorText(e))
      })
    return () => controller.abort()
  }, [detail, ordinal, room.updated])
  useEffect(() => {
    text.current?.scrollTo(0, 0)
  }, [preview?.version.id])
  const active = preview?.version.ordinal === ordinal ? preview : undefined
  const selected = active && active.version.id === active.current.id
  const past = active && active.position !== room.count - 1
  const stale = active && active.updated !== room.updated
  const confirmAction = async () => {
    if (!active || stale || selected || locked || submitting.current) return
    submitting.current = true
    save(true)
    fail('')
    try {
      const result = await request<Room>(past ? path + '/branch' : detail + '/select', {
        baseUpdated: active.updated,
        inputId: active.inputId,
        versionId: active.version.id,
        expectedVersionId: active.current.id,
        ...(past && { count: active.position + 1, answerId: target.answerId }),
      })
      close()
      if (past) branch(result)
      else apply(result)
    } catch (e) {
      if (e instanceof ConflictError) {
        try {
          await refresh()
        } catch {
          /* Keep the preview and prevent a blind retry. */
        }
      }
      fail(errorText(e))
      submitting.current = false
      save(false)
    }
  }
  return (
    <Modal
      title={t('chat.versions.title')}
      width={680}
      close={() => {
        if (!submitting.current) close()
      }}
    >
      <div
        className="stack answer-history"
        onKeyDown={(e) => {
          if (!active || saving || e.altKey || e.ctrlKey || e.metaKey) return
          if (e.key === 'ArrowLeft' && ordinal > 1) show(ordinal - 1)
          else if (e.key === 'ArrowRight' && ordinal < active.current.total) show(ordinal + 1)
          else return
          e.preventDefault()
        }}
      >
        {preview && (
          <div className="answer-version-line">
            <Pager ordinal={ordinal} total={preview.current.total} locked={saving} show={show} />
            <strong>
              {selected ? t('chat.versions.current') : t('chat.versions.preview', preview.current.ordinal)}
            </strong>
          </div>
        )}
        {active ? (
          <>
            <small className="hint">
              {[
                active.version.model,
                active.version.at && new Date(active.version.at).toLocaleString(locale()),
                active.version.edited && t('chat.versions.edited'),
              ]
                .filter(Boolean)
                .join(' · ')}
            </small>
            <div className="answer-version-text" ref={text} tabIndex={0}>
              {active.version.content}
              {active.version.assets
                .filter((a) => localImageUrl.test(a.url))
                .map((a) => (
                  <img key={a.path} src={a.url} alt={a.path} loading="lazy" />
                ))}
            </div>
            {active.version.priorInput && <small>{t('chat.versions.priorInput')}</small>}
            {!selected && (
              <p className="hint">{past ? t('chat.versions.branchHint') : t('chat.versions.memory')}</p>
            )}
            {locked && <p className="hint">{t('chat.versions.readOnly')}</p>}
            {stale && (
              <button className="secondary" onClick={() => refresh().catch((e) => fail(errorText(e)))}>
                {t('chat.versions.reload')}
              </button>
            )}
          </>
        ) : (
          !error && <p>{t('common.loading')}</p>
        )}
        {error && (
          <p role="alert" className="error">
            {error}
          </p>
        )}
        <div className="row">
          <span className="spacer" />
          <button className="secondary" disabled={saving} onClick={close}>
            {t('common.close')}
          </button>
          {active && !selected && (
            <button
              type="button"
              className="primary"
              disabled={saving || locked || stale}
              onClick={confirmAction}
            >
              {past && <GitBranch size={15} />}
              {past ? t('chat.versions.branch') : t('chat.versions.use')}
            </button>
          )}
        </div>
      </div>
    </Modal>
  )
}
