import { t, locale, providerName } from '../../i18n/index.ts'
import { useEffect, useRef } from 'react'
import { Info, RefreshCw } from 'lucide-react'
import { runsLocally } from '../../../shared/models/modelRoutes.ts'
import type { ContextRoute, Room, Settings } from '../../../shared/types.ts'
import { ContextStats } from '../context/ContextPreview.tsx'
import { useContextEstimate } from '../../shared/hooks/useContextEstimate.ts'
import { Modal } from '../../shared/ui/Modal.tsx'

type Props = {
  room: Room
  settings: Settings
  guidance: string
  edit: (text?: string) => void
  disabled: boolean
  openSettings: () => void
  preview: () => void
  send: () => void
}

function ModelName({ settings, route }: { settings: Settings; route?: ContextRoute }) {
  const model = route ?? settings.chat
  return (
    <small>{model.model ? providerName(model.provider) + ' · ' + model.model : t('chat.noChatModel')}</small>
  )
}

export function RetryPanel({ room, settings, guidance, edit, disabled, openSettings, preview, send }: Props) {
  const { spec, error, reload } = useContextEstimate({ room, settings, input: '', guidance, delay: 200 })
  const estimate = spec && 'inputParts' in spec ? spec : undefined
  const turn = estimate?.turnNumber ?? room.messages.filter((m) => m.role === 'user').length
  const field = useRef<HTMLTextAreaElement>(null)
  const missing = estimate?.recallReport?.selected?.some(
    (s) => s.mode === 'once' && s.outcome !== 'included' && s.outcome !== 'history',
  )
  const blocked = disabled || !!error || !!missing || !!estimate?.pinShortfall
  useEffect(() => {
    field.current?.focus({ preventScroll: true })
    field.current?.closest('section')?.scrollIntoView({ block: 'nearest' })
  }, [])
  return (
    <section
      className="retry-panel"
      aria-label={t('chat.regenerateReply')}
      onKeyDown={(event) => {
        if (event.nativeEvent.isComposing || event.key !== 'Escape') return
        event.stopPropagation()
        event.preventDefault()
        if (!disabled) edit()
      }}
    >
      <div className="retry-title">
        <h3>{t('chat.regenerateTurn', turn)}</h3>
        <button type="button" className="retry-link" onClick={preview} disabled={disabled}>
          <Info size={14} />
          {t('chat.contextPreview')}
        </button>
      </div>
      <ModelName settings={settings} route={estimate?.route} />
      <div className="retry-estimate">
        {error ? (
          <div role="alert" className="error">
            {error}{' '}
            <button type="button" className="retry-link" onClick={reload}>
              {t('program.checkAgain')}
            </button>
          </div>
        ) : estimate ? (
          <ContextStats settings={settings} room={room} spec={estimate} />
        ) : (
          <small role="status">{t('chat.checkingRetryContext')}</small>
        )}
        {missing && (
          <div className="retry-note" role="alert">
            {t('chat.onceSelectionTooLarge')}
          </div>
        )}
        {(error || !!estimate?.historyShortfall || !!estimate?.pinShortfall || !settings.chat.model) && (
          <button type="button" className="retry-link" onClick={openSettings} disabled={disabled}>
            {settings.chat.model ? t('chat.adjustInputLimit') : t('chat.chooseChatModel')}
          </button>
        )}
      </div>
      <div className="retry-title">
        <label htmlFor="retry-guidance">{t('chat.retryInstructions')}</label>
        <small>{guidance.length.toLocaleString(locale())} / 1,000</small>
      </div>
      <textarea
        id="retry-guidance"
        ref={field}
        rows={3}
        maxLength={1000}
        readOnly={disabled}
        autoComplete="off"
        value={guidance}
        placeholder={t('chat.retryInstructionsPlaceholder')}
        aria-describedby="retry-hint"
        onChange={(e) => edit(e.target.value)}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.key !== 'Enter' || !(e.ctrlKey || e.metaKey)) return
          e.preventDefault()
          if (!e.repeat && !blocked) send()
        }}
      />
      <small id="retry-hint">
        {t('chat.retryInstructionsHint')}
        {settings.chat.model &&
          !(estimate?.route?.local ?? runsLocally(settings.chat)) &&
          t('chat.retryExternalNotice')}
      </small>
      <div className="retry-actions">
        <small>{t('chat.retryShortcut')}</small>
        <button type="button" className="secondary" disabled={disabled} onClick={() => edit()}>
          {t('common.cancel')}
        </button>
        <button type="button" className="primary" disabled={blocked} onClick={send}>
          <RefreshCw size={15} />
          {guidance.trim() ? t('chat.regenerateWithInstructions') : t('chat.regenerateAsIs')}
        </button>
      </div>
    </section>
  )
}

export function HistoryWarning({
  tokens,
  settings,
  close,
  openSettings,
  proceed,
}: {
  tokens: number
  settings: Settings
  close: () => void
  openSettings: () => void
  proceed: () => void
}) {
  return (
    <Modal title={t('chat.previousExchangeTooLarge')} width={530} close={close}>
      <div className="stack">
        <ModelName settings={settings} />
        <p>
          {t('chat.shortfallPrefix')}
          <b>{t('common.tokenCount', tokens.toLocaleString(locale()))}</b>
          {t('chat.shortfallSuffix')}
        </p>
        <p className="hint">{t('chat.omitHistoryWarning')}</p>
        <p className="hint">
          {t('chat.inputSettingsHint')}
          {!runsLocally(settings.chat) && t('chat.increasedInputCost')}
        </p>
        <div className="retry-actions">
          <button type="button" className="secondary" onClick={close}>
            {t('common.cancel')}
          </button>
          <button type="button" className="secondary" onClick={openSettings}>
            {t('chat.adjustInputLimit')}
          </button>
          <button type="button" className="primary" onClick={proceed}>
            {t('chat.continueWithoutHistory')}
          </button>
        </div>
      </div>
    </Modal>
  )
}
