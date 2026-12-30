import { t } from '../i18n/index.ts'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronUp, Cloud, Monitor } from 'lucide-react'
import type { Settings, ModelRef } from '../../shared/types.ts'
import {
  activeModel,
  connectedSettings,
  consentScope,
  runsLocally,
  type ConnectedSettings,
} from '../../shared/models/modelRoutes.ts'
import { modelRef, needKey, sameModel, selectModel } from '../../shared/models/modelChoices.ts'
import { ProviderMark } from '../settings/models/ProviderMark.tsx'
import { Modal } from '../shared/ui/Modal.tsx'
import { errorText } from '../shared/api/api.ts'
import { modelInfo, priceLabel } from '../../shared/models/modelCatalog.ts'
import { useCostDisplay } from '../shared/ui/CostDisplay.tsx'
import { ManageFavorites } from './session/RoomModelChoice.tsx'
import { roomChoices } from './session/roomModelEdits.ts'
import { intervalLabel } from './memory/memorySchedule.ts'

export function RouteReview({ settings: s }: { settings: ConnectedSettings }) {
  return (
    <section className="pick-review">
      <h3>{t('chat.externalDataReview')}</h3>
      {(['chat', 'memory'] as const).map((role) => {
        const m = activeModel(s, role)
        const c = s.connections.find((v) => v.id === m.connectionId)
        if (!c)
          return (
            <div role="alert" key={role}>
              {t('model.picker.missingConnection')}
            </div>
          )
        const local = runsLocally(c)
        return (
          <div key={role}>
            <strong>
              {role === 'chat' ? t('common.chat') : t('common.memoryAndRelationships')} → {c.name} ·{' '}
              {local ? t('common.local') : t('common.externalApi')}
            </strong>
            <small>
              {m.model} · {c.baseUrl}
            </small>
            {!local && (
              <p>
                {role === 'chat'
                  ? t('chat.externalChatScope')
                  : t('chat.externalMemoryScope', intervalLabel(s.interval))}
              </p>
            )}
          </div>
        )
      })}
      <p>{t('chat.externalPrivacyNotice')}</p>
    </section>
  )
}

type Props = {
  settings: Settings
  open: () => void
  save: (s: Settings) => Promise<void>
  remote?: boolean
  manageFavorites?: () => void
  draftOpen?: boolean
}
export function QuickModels({ settings, open, save, remote, draftOpen, manageFavorites }: Props) {
  const { money } = useCostDisplay()
  const [selected, choose] = useState<ModelRef>()
  const [reviewed, confirm] = useState('')
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const s = connectedSettings(settings)
  const options = roomChoices(s)
  const current = s.connections.find((c) => c.id === s.chat.connectionId)
  const recording = s.connections.find((c) => c.id === s.memory.connectionId)
  const memoryLabel = (recording ? recording.name + ' · ' : '') + (s.memory.model || t('common.unspecified'))
  const selectable = !!current && !!s.chat.model && (!s.separate || (!!recording && !!s.memory.model))
  const candidate = selectable && selected && options.find((ref) => sameModel(ref, selected))
  const draft = candidate ? selectModel(s, 'chat', candidate) : s
  const external = candidate ? consentScope(draft) : undefined
  const review = !!external && reviewed === external
  const key = candidate && needKey(draft)
  const close = () => {
    if (!busy) {
      choose(undefined)
      confirm('')
      warn('')
    }
  }
  const Icon = runsLocally(s.chat) ? Monitor : Cloud
  async function apply() {
    if (!candidate) return
    if (external && external !== s.externalConsent && !review) {
      confirm(external)
      return
    }
    setBusy(true)
    try {
      await save({ ...draft, externalConsent: external || undefined })
      choose(undefined)
      confirm('')
    } catch (e) {
      // A conflict can refresh the destinations. Reconfirm the new scope before applying.
      confirm('')
      warn(errorText(e))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <button
        type="button"
        className="model"
        aria-label={t('chat.quickModelSwitch', s.chat.model || t('common.chooseModel'))}
        title={t(
          'chat.currentRoomModel',
          current?.name ?? t('common.unspecified'),
          s.chat.model || t('common.chooseModel'),
          s.separate ? t('chat.memoryModelLine', memoryLabel) : '',
        )}
        onClick={() => (!draftOpen && selectable ? choose(modelRef(s.chat)[0]) : open())}
      >
        <span className="shortcut-scope">{t('session.shortcuts.thisChat')}</span>
        <Icon size={14} />
        <span className="model-name">{s.chat.model.replace(/^models\//, '') || t('common.chooseModel')}</span>
        <ChevronUp size={13} />
      </button>
      {selected &&
        createPortal(
          <Modal title={t('chat.changeRoomModel')} width={500} close={close}>
            <div className="stack pick-quick">
              {review ? (
                <RouteReview settings={draft} />
              ) : (
                <>
                  <div className="pick-current">
                    <small>{t('model.favorites.current')}</small>
                    <strong>{s.chat.model}</strong>
                    <small>{current?.name}</small>
                  </div>
                  <div className="row">
                    <strong>{t('common.favorite')}</strong>
                    <span className="spacer" />
                    <ManageFavorites manageFavorites={manageFavorites} disabled={busy} />
                  </div>
                  {!options.length && <div className="hint">{t('model.picker.noFavorites')}</div>}
                  <div className="pick-shortlist">
                    {options.map((ref) => {
                      const c = s.connections.find((v) => v.id === ref.connectionId)!
                      const active = !!candidate && sameModel(candidate, ref)
                      return (
                        <button
                          type="button"
                          key={JSON.stringify(ref)}
                          aria-pressed={active}
                          onClick={() => {
                            choose(ref)
                            warn('')
                          }}
                          disabled={busy}
                        >
                          <ProviderMark provider={c.provider} />
                          <span>
                            <b>{ref.model}</b>
                            <small>
                              {c.name} · {runsLocally(c) ? t('common.local') : t('common.externalApi')}
                            </small>
                            {!runsLocally(c) && (
                              <small>{priceLabel(modelInfo(s, { ...c, ...ref }).rates, money, t)}</small>
                            )}
                          </span>
                          {active && <Check size={18} />}
                        </button>
                      )
                    })}
                  </div>
                  <div className="hint">
                    {draft.separate
                      ? t('chat.keepMemoryModel', memoryLabel)
                      : t('chat.memoryModelWillChange')}
                  </div>
                </>
              )}
              {key && (
                <div role="alert" className="error">
                  {key.name} ·{' '}
                  {remote ? t('chat.reauthenticateOnDesktop') : t('chat.reauthenticateInSettings')}
                </div>
              )}
              {error && (
                <div className="error" role="alert">
                  {error}
                </div>
              )}
              <div className="actions">
                <small className="spacer">{t('chat.nextRequestThisRoom')}</small>
                {review && (
                  <button type="button" className="secondary" disabled={busy} onClick={() => confirm('')}>
                    {t('common.back')}
                  </button>
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={
                    busy ||
                    !candidate ||
                    !!key ||
                    !draft.chat.model ||
                    (sameModel(s.chat, draft.chat) && (!external || external === s.externalConsent))
                  }
                  onClick={apply}
                >
                  {busy
                    ? t('common.saving')
                    : review
                      ? t('common.acceptAndApply')
                      : external && external !== s.externalConsent
                        ? t('chat.reviewDataScope')
                        : t('common.applyChanges')}
                </button>
              </div>
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}
