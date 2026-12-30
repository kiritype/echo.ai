import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { GitBranch } from 'lucide-react'
import type { AnswerPreview, Bot, Room } from '../../../shared/types.ts'
import { speakerDisplay } from '../../../shared/chat/speakers.ts'
import { readingStyle } from '../../../shared/chat/reading.ts'
import { t } from '../../i18n/index.ts'
import { errorText, type AnswerTarget } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { RichText } from '../../shared/ui/RichText.tsx'
import { AnswerReceiptButton, TokenReceipts } from '../context/TokenReceipts.tsx'
import { VersionPager, versionTarget } from './AnswerVersions.tsx'
import { VariableOutcome } from './VariableOutcome.tsx'

export function AnswerHistory({
  room,
  bot,
  preview,
  locked,
  show,
  branch,
  close,
}: {
  room: Room
  bot: Bot
  preview: AnswerPreview
  locked: boolean
  show: (ordinal: number) => void
  branch: (target?: AnswerTarget) => Promise<void>
  close: () => void
}) {
  const { position, version, current } = preview
  const { prefs } = room
  const speakers = useMemo(() => speakerDisplay(bot, prefs), [bot, prefs])
  const [receipt, setReceipt] = useState(false)
  const [saving, save] = useState(false)
  const [error, fail] = useState('')
  const submitting = useRef(false)
  const content = useRef<HTMLDivElement>(null)
  useEffect(() => {
    content.current?.focus({ preventScroll: true })
  }, [])
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = 0
  }, [version.id])
  const answerId = room.messageIds?.[position]
  if (!answerId || position >= room.count - 1) return null
  const busy = locked || saving || preview.updated !== room.updated
  function step(ordinal: number) {
    if (busy || ordinal < 1 || ordinal > version.total) return
    fail('')
    show(ordinal)
  }
  async function fork() {
    if (!answerId || busy || submitting.current) return
    submitting.current = true
    save(true)
    try {
      await branch(versionTarget(answerId, preview))
      close()
    } catch (e) {
      fail(errorText(e))
      submitting.current = false
      save(false)
    }
  }
  return (
    <Modal title={t('chat.versions.title')} width={680} close={() => !submitting.current && close()}>
      <div
        className="stack answer-history"
        onKeyDown={(e) => {
          if (receipt || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return
          if (e.key === 'ArrowLeft') step(version.ordinal - 1)
          else if (e.key === 'ArrowRight') step(version.ordinal + 1)
          else return
          e.preventDefault()
        }}
      >
        <div className="row">
          <strong>{t('chat.versions.confirmed', current.ordinal)}</strong>
          <VersionPager current={version} show={step} locked={busy} />
        </div>
        <div
          ref={content}
          className="answer-history-content"
          tabIndex={0}
          style={{ fontSize: prefs.fontSize, lineHeight: prefs.lineHeight, ...readingStyle(prefs) }}
        >
          <RichText
            key={version.id}
            content={version.content}
            bot={bot}
            snapshot={version.assets}
            userName={prefs.userName}
            dialogue={prefs.dialogue}
            speakers={speakers}
            showMessageImages={prefs.showMessageImages}
            replyId={prefs.externalImages !== false ? answerId : undefined}
            replyVersion={version.id}
          />
          <VariableOutcome result={version.variableResult} />
        </div>
        {version.priorInput && <small className="hint">{t('chat.versions.priorInput')}</small>}
        <p className="hint">{t('chat.versions.branchHint')}</p>
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <div className="row">
          <AnswerReceiptButton latest lore={version.lore} open={() => setReceipt(true)} />
          <button className="primary" type="button" disabled={busy} onClick={fork}>
            <GitBranch size={15} />
            {t('chat.versions.branch')}
          </button>
        </div>
        {receipt && (
          <TokenReceipts
            roomId={room.id}
            botId={room.botId}
            position={position}
            messageId={answerId}
            answerVersion={version}
            close={() => setReceipt(false)}
          />
        )}
      </div>
    </Modal>
  )
}
