import { ChevronDown, Copy, Cpu } from 'lucide-react'
import type { ModelConfig, Settings } from '../../../shared/types.ts'
import { memoryDefaults } from '../../../shared/defaults.ts'
import { needKey, selectModel, shareMemory } from '../../../shared/models/modelChoices.ts'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import {
  activeModel,
  connectedSettings,
  consentScope,
  type ConnectedSettings,
  type Role,
} from '../../../shared/models/modelRoutes.ts'
import { defaultRoomModels, roomModelsValid } from '../../../shared/models/roomModels.ts'
import { modelEffortLevels } from '../../../shared/models/reasoning.ts'
import { t } from '../../i18n/index.ts'
import { reasoningLabels } from '../../shared/ui/reasoningLabels.ts'
import { RouterReasoningField } from '../../settings/models/ModelAssignments.tsx'
import { RouteReview } from '../QuickModels.tsx'
import { Disclosure, Slider, Toggle } from './SessionControls.tsx'
import { copyRoomModels, modelTemperature, roomChoices } from './roomModelEdits.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'
import { ScopeBadge } from './ScopeBadge.tsx'

export function RoomApproval({
  settings: s,
  assign,
  pendingOnly,
}: {
  settings: ConnectedSettings
  assign: (next: Settings) => void
  pendingOnly?: boolean
}) {
  const scope = consentScope(s)
  const approved = s.externalConsent === scope
  if (!scope || (pendingOnly && approved)) return null
  return (
    <Disclosure
      key={scope}
      expanded={!approved}
      title={t('model.transfer.title')}
      value={approved ? undefined : t('session.shortcuts.checkRequired')}
    >
      <RouteReview settings={s} />
      <Toggle
        target="externalConsent"
        label={t('scope.consent')}
        checked={approved}
        change={(allowed) => assign({ ...s, externalConsent: allowed ? scope : undefined })}
      />
    </Disclosure>
  )
}

export function RoomModels({
  settings,
  prefs,
  edit,
  link,
  defaults,
}: RoomSettingsEditor & { defaults: Settings }) {
  const s = connectedSettings(settings)
  const base = connectedSettings(defaults)
  const memory = activeModel(s, 'memory')
  const valid = roomModelsValid(s, prefs.models ?? defaultRoomModels(s))
  const missing = needKey(s)
  const unbound = !!(prefs.models?.chat.model && !s.chat.model)
  const info = modelInfo(s, memory)
  const levels = modelEffortLevels(memory, info)
  const fixedTemperature = modelTemperature(memory)
  const assign = (next: Settings) => edit({ models: defaultRoomModels(next) })
  function changeMemory(patch: Partial<ModelConfig>) {
    const role = s.separate ? 'memory' : 'chat'
    assign({ ...s, [role]: { ...memory, ...patch } })
  }

  function picker(role: Role) {
    const model = s[role]
    const connection = s.connections.find((c) => c.id === model.connectionId)
    const label = role === 'chat' ? t('model.picker.chatModel') : t('common.memoryAndRelationships')
    const choices = connection ? roomChoices(s, base, [connection]) : []
    return (
      <div className="sp-stack room-model-fields" data-scope-target={role + 'Model'}>
        <label className="field">
          {label}
          <select
            value={connection?.id ?? ''}
            onChange={(event) =>
              assign(
                selectModel(s, role, {
                  connectionId: event.target.value,
                  model: '',
                }),
              )
            }
          >
            {!connection && (
              <option value="" disabled>
                {t('model.picker.missingConnection')}
              </option>
            )}
            {s.connections.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <div className="room-model-id">
          <input
            aria-label={label + ' · ' + t('model.assignment.enterModelId')}
            disabled={!connection}
            autoComplete="off"
            spellCheck={false}
            placeholder={t('model.assignment.enterModelId')}
            value={model.model}
            onChange={(event) =>
              assign(
                selectModel(
                  s,
                  role,
                  {
                    connectionId: connection!.id,
                    model: event.target.value.trim(),
                  },
                  'typing',
                ),
              )
            }
          />
          {!!choices.length && connection && (
            <label title={t('common.allModels')}>
              <ChevronDown size={16} aria-hidden="true" />
              <select
                aria-label={label + ' · ' + t('common.allModels')}
                value={choices.some((c) => c.model === model.model) ? model.model : ''}
                onChange={(event) =>
                  assign(
                    selectModel(s, role, {
                      connectionId: connection.id,
                      model: event.target.value,
                    }),
                  )
                }
              >
                <option value="" disabled>
                  {t('common.chooseModel')}
                </option>
                {choices.map((c) => (
                  <option key={c.model} value={c.model}>
                    {c.model}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </div>
    )
  }
  return (
    <>
      <div className="sp-label">
        {t('scope.fixedModels')} <ScopeBadge />
      </div>
      <div className="sp-card sp-stack room-models">
        {unbound && (
          <small role="alert" className="error" data-scope-target="chatModel">
            <span data-scope-target="memoryModel">
              {t('scope.changedConnection', prefs.models?.chat.model ?? '')}
            </span>
          </small>
        )}
        {!unbound && (
          <>
            {picker('chat')}
            {s.chat.provider === 'lmstudio' && (
              <Toggle
                label={t('model.generation.disableReasoning')}
                checked={!!s.chat.disableReasoning}
                change={(disableReasoning) => assign({ ...s, chat: { ...s.chat, disableReasoning } })}
              />
            )}
            {s.chat.provider === 'openrouter' && typeof s.chat.routerReasoning === 'number' && (
              <RouterReasoningField
                config={s.chat}
                cachedOptions={modelInfo(s, s.chat).routerOptions}
                change={(routerReasoning) => assign({ ...s, chat: { ...s.chat, routerReasoning } })}
              />
            )}
            <Toggle
              target={s.separate ? undefined : 'memoryModel'}
              label={t('scope.shareMemory')}
              checked={!s.separate}
              change={(shared) => assign(shareMemory(s, shared))}
            />
            {s.separate && picker('memory')}
          </>
        )}
        <div className="room-model-defaults" data-scope-target={valid ? undefined : 'memoryOutput'}>
          <strong>{t('scope.newRoom')}</strong>
          <small>
            {t('common.chat')} · {base.chat.model || t('common.modelNotSet')}
          </small>
          <small>
            {t('common.memory')} ·{' '}
            {base.separate ? base.memory.model || t('common.modelNotSet') : t('model.picker.sameAsChat')}
          </small>
          <button
            type="button"
            className="secondary"
            onClick={() => edit({ models: copyRoomModels(defaults, s) })}
          >
            <Copy size={14} />
            {t('scope.copy')}
          </button>
          <small>{t('scope.copyHint')}</small>
        </div>
        {valid && (
          <Disclosure
            title={t('scope.memoryOptions')}
            value={t('model.picker.inputAndOutput', s.memorySize, memory.maxTokens)}
          >
            <label className="field">
              {t('settings.fields.memoryInputLimit')}
              <input
                type="number"
                min="1024"
                value={s.memorySize || ''}
                onChange={(e) => assign({ ...s, memorySize: Number(e.target.value) })}
              />
            </label>
            <label className="field">
              {t('settings.fields.memoryOutputLimit')}
              <input
                data-option="memoryOutput"
                data-scope-target="memoryOutput"
                type="number"
                min="128"
                value={memory.maxTokens || ''}
                onChange={(e) => changeMemory({ maxTokens: Number(e.target.value) })}
              />
            </label>
            {!s.separate ? (
              <small>{t('scope.sharedBudget', memoryDefaults.temperature)}</small>
            ) : (
              <>
                {fixedTemperature ? (
                  <small>{t('session.output.useModelTemperature')}</small>
                ) : (
                  <Slider
                    label={t('settings.fields.memoryTemperature')}
                    value={memory.temperature}
                    max={2}
                    step={0.01}
                    change={(temperature) => changeMemory({ temperature })}
                  />
                )}
                {memory.provider === 'openrouter' && (
                  <RouterReasoningField
                    config={memory}
                    cachedOptions={info.routerOptions}
                    change={(routerReasoning) => changeMemory({ routerReasoning })}
                  />
                )}
                {levels.length > 0 && (
                  <label className="field">
                    {t('session.reasoning.effort')}
                    <select
                      value={memory.reasoningEffort ?? ''}
                      onChange={(e) =>
                        changeMemory({
                          reasoningEffort: levels.find((v) => v === e.target.value),
                        })
                      }
                    >
                      <option value="">{reasoningLabels.provider}</option>
                      {levels.map((level) => (
                        <option key={level} value={level}>
                          {reasoningLabels[level]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {memory.provider === 'lmstudio' && (
                  <Toggle
                    label={t('model.generation.disableReasoning')}
                    checked={!!memory.disableReasoning}
                    change={(disableReasoning) => changeMemory({ disableReasoning })}
                  />
                )}
              </>
            )}
          </Disclosure>
        )}
        {missing && (
          <small className="error">
            {missing.name} · {t('model.picker.authRequired')}
          </small>
        )}
        {valid && <RoomApproval settings={s} assign={assign} />}
        {link('settings', t('navigation.settings'), <Cpu size={18} />, t('scope.sharedSettings'))}
      </div>
    </>
  )
}
