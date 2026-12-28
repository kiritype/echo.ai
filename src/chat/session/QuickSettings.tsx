import { useMemo, useState } from 'react'
import { ChevronRight, Columns2, SlidersHorizontal } from 'lucide-react'
import { limits, modelInfo } from '../../../shared/models/modelCatalog.ts'
import { needKey, sameModel, selectModel, shareMemory } from '../../../shared/models/modelChoices.ts'
import { connectedSettings, type Role } from '../../../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomModelsValid } from '../../../shared/models/roomModels.ts'
import type { Settings } from '../../../shared/types.ts'
import { locale, t } from '../../i18n/index.ts'
import { roomChoices } from './roomModelEdits.ts'
import { RoomApproval } from './RoomModels.tsx'
import { RoomReasoning } from './RoomReasoning.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'
import { RoomSearchChat } from './RoomSearchChat.tsx'
import type { RoomSettingsEditor, SessionTab } from './sessionTypes.ts'
import './QuickSettings.css'

type Props = RoomSettingsEditor & {
  defaults: Settings
  go: (tab: SessionTab) => void
}

export function QuickSettings({ settings, prefs, edit, defaults, go }: Props) {
  const [compare, setCompare] = useState(false)
  // A pinned drawer also re-renders while the answer streams. Both pickers
  // can share one catalog until the settings change.
  const { s, base, choices, groups } = useMemo(() => {
    const s = connectedSettings(settings)
    const base = connectedSettings(defaults)
    const choices = roomChoices(s, base, s.connections)
    const groups = s.connections.map(({ id, name }) => {
      const options = choices.flatMap(({ connectionId, model }, index) =>
        connectionId === id
          ? [
              <option key={model} value={index}>
                {model}
              </option>,
            ]
          : [],
      )
      return options.length ? (
        <optgroup key={id} label={name}>
          {options}
        </optgroup>
      ) : null
    })
    return { s, base, choices, groups }
  }, [settings, defaults])
  const unbound = !!(prefs.models?.chat.model && !s.chat.model)
  const valid = roomModelsValid(s, prefs.models ?? defaultRoomModels(s))
  const missing = needKey(s)
  const assign = (next: Settings) => edit({ models: defaultRoomModels(next) })
  const { maxOutput } = limits(modelInfo(s, s.chat), prefs.maxTokens)
  const invalid =
    !Number.isSafeInteger(prefs.maxTokens) ||
    prefs.maxTokens < 128 ||
    prefs.maxTokens > (maxOutput ?? Infinity)
  const shared = t('model.picker.sameAsChat')
  const original = (value: string) =>
    compare && (
      <small>
        {t('scope.newRoom')} · {value}
      </small>
    )

  function picker(role: Role) {
    const memory = role === 'memory'
    const label = memory ? t('quickSettings.memory') : t('model.picker.chatModel')
    const selected = choices.findIndex((ref) => sameModel(ref, s[role]))
    const sharing = memory && !s.separate
    const description = (source: typeof s) => {
      const config = source[role]
      if (!config.model) return t('common.modelNotSet')
      const connection = source.connections.find((c) => c.id === config.connectionId)
      return [connection?.name, config.model].filter(Boolean).join(' · ')
    }
    return (
      <label className="quick-field">
        <strong>{label}</strong>
        <select
          aria-label={label}
          title={sharing ? shared : description(s)}
          value={sharing ? 'shared' : selected}
          onChange={(event) => {
            const value = event.currentTarget.value
            if (value === 'detail') return go('output')
            if (value === 'shared') return assign(shareMemory(s, true))
            const ref = choices[Number(value)]
            if (ref) assign(selectModel(s, role, ref))
          }}
        >
          {memory && <option value="shared">{shared}</option>}
          {selected < 0 && (
            <option disabled value="-1">
              {t('common.chooseModel')}
            </option>
          )}
          {groups}
          <option value="detail">{t('model.assignment.enterModelId')}…</option>
        </select>
        {original(memory && !base.separate ? shared : description(base))}
      </label>
    )
  }

  return (
    <>
      <div className="sp-label quick-title">
        <span>
          {t('quickSettings.title')}
          <ScopeBadge />
        </span>
        <button type="button" aria-pressed={compare} onClick={() => setCompare(!compare)}>
          <Columns2 size={14} />
          {compare ? t('quickSettings.hide') : t('quickSettings.compare')}
        </button>
      </div>
      <div className="sp-card quick-settings">
        {unbound ? (
          <small className="error" role="alert">
            {t('scope.changedConnection', prefs.models?.chat.model ?? '')}
          </small>
        ) : (
          <>
            {picker('chat')}
            {picker('memory')}
            {missing && (
              <small className="error">
                {missing.name} · {t('model.picker.authRequired')}
              </small>
            )}
            {valid && <RoomApproval settings={s} assign={assign} pendingOnly />}
          </>
        )}
        <label className="quick-field">
          <strong>{t('session.output.totalLimit')}</strong>
          <span className="quick-tokens">
            <input
              aria-label={t('session.output.totalLimit')}
              aria-invalid={invalid}
              type="number"
              min={128}
              max={maxOutput}
              value={prefs.maxTokens || ''}
              onChange={(e) => edit({ maxTokens: Number(e.currentTarget.value) })}
            />
            {t('common.tokens')}
          </span>
          {original(t('common.tokenCount', base.chat.maxTokens.toLocaleString(locale())))}
          {invalid && (
            <small className="error">
              {maxOutput !== undefined && prefs.maxTokens > maxOutput
                ? t('session.output.allowedMaximum', maxOutput.toLocaleString(locale()))
                : t('session.output.invalidLimit')}
            </small>
          )}
        </label>
        <RoomReasoning
          prefs={prefs}
          settings={settings}
          edit={edit}
          compact
          compare={compare ? defaults : undefined}
        />
        <RoomSearchChat prefs={prefs} settings={settings} edit={edit} details={() => go('searchChat')} />
        <button type="button" className="sp-link" onClick={() => go('output')}>
          <SlidersHorizontal size={15} />
          <strong>{t('quickSettings.details')}</strong>
          <ChevronRight size={15} />
        </button>
      </div>
      {compare && <small>{t('quickSettings.hint')}</small>}
    </>
  )
}
