import { t } from '../i18n/index.ts'
import { useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronUp, Cloud, ExternalLink, Monitor, Star } from 'lucide-react'
import type { Settings, ModelRef } from '../../shared/types.ts'
import {
  activeModel,
  connectedSettings,
  consentScope,
  runsLocally,
  type ConnectedSettings,
} from '../../shared/models/modelRoutes.ts'
import { modelRef, needKey, sameModel, selectModel, uniqueChoices } from '../../shared/models/modelChoices.ts'
import { ProviderMark } from '../settings/models/ProviderMark.tsx'
import { Modal } from '../shared/ui/Modal.tsx'
import { errorText } from '../shared/api/api.ts'
import { modelInfo, priceLabel } from '../../shared/models/modelCatalog.ts'
import { useCostDisplay } from '../shared/ui/CostDisplay.tsx'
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
  draftOpen?: boolean
}
export function QuickModels({ settings, open, save, remote, draftOpen }: Props) {
  const { money } = useCostDisplay()
  const [selected, choose] = useState<ModelRef>()
  const [reviewed, confirm] = useState('')
  const [error, warn] = useState('')
  const [busy, setBusy] = useState(false)
  const s = connectedSettings(settings)
  const options = uniqueChoices(
    s.connections,
    modelRef(s.chat),
    s.modelFavorites ?? [],
    s.recentModels ?? [],
    modelRef(activeModel(s, 'memory')),
  )
  const current = s.connections.find((c) => c.id === s.chat.connectionId)
  const recording = s.connections.find((c) => c.id === s.memory.connectionId)
  const memoryLabel = (recording ? recording.name + ' · ' : '') + (s.memory.model || t('common.unspecified'))
  const selectable = !!current && !!s.chat.model && (!s.separate || (!!recording && !!s.memory.model))
  const draft =
    selectable && selected && options.some((o) => sameModel(o, selected))
      ? selectModel(s, 'chat', selected)
      : s
  const external = consentScope(draft)
  const review = !!external && reviewed === external
  const key = needKey(draft)
  const close = () => {
    if (!busy) {
      choose(undefined)
      confirm('')
      warn('')
    }
  }
  const show = () => {
    close()
    open()
  }
  const Icon = runsLocally(s.chat) ? Monitor : Cloud
  async function apply() {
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
        onClick={() =>
          !draftOpen && selectable && options.length ? choose(modelRef(s.chat)[0] ?? options[0]) : open()
        }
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
                  <div className="row">
                    <strong>{t('chat.favoriteAndRecentModels')}</strong>
                    <span className="spacer" />
                    <button type="button" className="secondary" onClick={show}>
                      {t('common.allModels')}
                      <ExternalLink size={14} />
                    </button>
                  </div>
                  <div className="pick-shortlist">
                    {options.map((ref) => {
                      const c = s.connections.find((v) => v.id === ref.connectionId)!
                      const active = sameModel(draft.chat, ref)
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
                          {s.modelFavorites?.some((m) => sameModel(m, ref)) && <Star size={14} />}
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
