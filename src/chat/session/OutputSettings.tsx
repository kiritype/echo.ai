import { t, locale } from '../../i18n/index.ts'
import { FilePenLine } from 'lucide-react'
import { limits, modelInfo, roomInput } from '../../../shared/models/modelCatalog.ts'
import { runsLocally } from '../../../shared/models/modelRoutes.ts'
import { roomReasoning } from '../../../shared/models/reasoning.ts'
import { roomFlex } from '../../../shared/models/flexAccess.ts'
import { tierRates } from '../../../shared/models/serviceTier.ts'
import type { Bot, Prefs, Room, Settings } from '../../../shared/types.ts'
import { ConditionalSettings } from './ConditionalSettings.tsx'
import { InputBudget } from '../context/InputBudget.tsx'
import { RoomReasoning } from './RoomReasoning.tsx'
import { RoomSearchChat } from './RoomSearchChat.tsx'
import { RoomTier } from './RoomTier.tsx'
import { InputCache } from './InputCache.tsx'
import { Disclosure, Slider, TextBox, Toggle } from './SessionControls.tsx'
import { modelSource, ScopeBadge } from './ScopeBadge.tsx'
import { modelTemperature } from './roomModelEdits.ts'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function outputLimits(room: Room, prefs: Prefs, settings: Settings) {
  const model = settings.chat.model.trim()
  const base = modelInfo(settings, settings.chat)
  const flex = roomFlex(settings, settings.chat, prefs.flex?.chat, base.flex)
  const rates = flex.unavailable
    ? undefined
    : tierRates(settings.chat, base.rates, flex.selected ? 'flex' : 'standard', Date.now(), flex.info)
  const info = { ...base, rates }
  const roomCaps = limits(info, prefs.maxTokens)
  const customInput = roomInput(settings, prefs.inputLimit)
  const desired = customInput ?? settings.contextSize
  const effective = Math.min(desired, roomCaps.maxInput ?? Infinity)
  const inputEdited = customInput !== roomInput(settings, room.prefs.inputLimit)
  const invalidInput =
    customInput !== undefined &&
    inputEdited &&
    (!Number.isSafeInteger(customInput) || customInput < 1024 || customInput > effective)
  const roomOutputMax = roomCaps.maxOutput ?? Math.max(32768, prefs.maxTokens)
  // Selecting a model with a smaller budget can invalidate an existing limit.
  // Keep that saved value intact on unrelated edits, just as the prefs API does.
  const invalidOutput =
    (inputEdited || room.prefs.maxTokens !== prefs.maxTokens) &&
    (!Number.isSafeInteger(prefs.maxTokens) || prefs.maxTokens < 128 || prefs.maxTokens > roomOutputMax)
  return {
    model,
    info,
    roomCaps,
    customInput,
    desired,
    effective,
    inputEdited,
    invalidInput,
    roomOutputMax,
    invalidOutput,
  }
}

type Props = RoomSettingsEditor & {
  budget: ReturnType<typeof outputLimits>
  lore?: Bot['lore']
  prompt?: string
}

export function OutputSettings({ room, prefs, settings, edit, budget, lore = [], prompt }: Props) {
  const { model, info, roomCaps, customInput, desired, effective, inputEdited, invalidInput, roomOutputMax } =
    budget
  function setInput(tokens: number) {
    edit({ inputLimit: { connectionId: settings.chat.connectionId ?? 'legacy-chat', model, tokens } })
  }
  const reasoningBudget =
    settings.chat.provider === 'openrouter' &&
    typeof settings.chat.routerReasoning === 'number' &&
    !roomReasoning(settings, prefs.reasoning)
      ? settings.chat.routerReasoning
      : undefined
  const fixedTemperature = modelTemperature(settings.chat)
  return (
    <>
      <RoomTier prefs={prefs} settings={settings} edit={edit} />
      <RoomSearchChat prefs={prefs} settings={settings} edit={edit} />
      <div className="sp-label">
        {t('session.input.continuePrompt')}
        <ScopeBadge source={prefs.continuePrompt == null ? 'default' : 'room'} />
      </div>
      <div className="sp-card sp-stack">
        <TextBox
          label={t('session.input.continuePrompt')}
          target="continuePrompt"
          value={prefs.continuePrompt ?? t('chat.defaultContinuePrompt')}
          placeholder={t('chat.defaultContinuePrompt')}
          rows={2}
          max={1000}
          change={(continuePrompt) => edit({ continuePrompt })}
        />
        {prefs.continuePrompt != null && !prefs.continuePrompt.trim() && (
          <small className="error">{t('session.validation.emptyContinuePrompt')}</small>
        )}
        <small>{t('session.input.continueHint')}</small>
        <button
          type="button"
          className="secondary"
          disabled={prefs.continuePrompt == null}
          onClick={() => edit({ continuePrompt: null })}
        >
          {t('session.input.restoreContinuePrompt')}
        </button>
      </div>
      <div className="sp-label">
        {t('session.input.title')}
        <ScopeBadge source={modelSource(customInput != null, !!prefs.inputLimit)} />
      </div>
      <div className="sp-card sp-stack sp-budget">
        <InputBudget
          info={info}
          input={effective}
          output={prefs.maxTokens}
          local={runsLocally(settings.chat)}
          disabled={!model}
          change={setInput}
        />
        <label className="field" data-scope-target="inputLimit">
          {t('session.input.manualTokens')}
          <input
            className="room-output-limit"
            type="number"
            disabled={!model}
            min={1024}
            max={roomCaps.maxInput}
            value={(inputEdited ? desired : effective) || ''}
            onChange={(e) => setInput(Number(e.currentTarget.value))}
          />
        </label>
        {invalidInput ? (
          <small className="error">{t('session.input.allowedRange')}</small>
        ) : (
          desired > effective && (
            <small>{t('session.input.reserveOutput', effective.toLocaleString(locale()))}</small>
          )
        )}
        {!model ? (
          <small>{t('session.input.selectChatFirst')}</small>
        ) : customInput !== undefined ? (
          <>
            <small>{t('session.input.modelScope')}</small>
            <button type="button" className="secondary" onClick={() => edit({ inputLimit: undefined })}>
              {t('session.input.globalTokens', settings.contextSize.toLocaleString(locale()))}
            </button>
          </>
        ) : (
          <small>
            {t('session.input.inheritedHint')}
            {prefs.inputLimit && t('session.input.replaceOverride')}
          </small>
        )}
        <InputCache prefs={prefs} settings={settings} edit={edit} />
      </div>
      <div className="sp-label">{t('session.output.title')}</div>
      <div className="sp-card sp-stack sp-budget">
        <Slider
          label={t('session.output.totalLimit')}
          source="room"
          value={prefs.maxTokens}
          min={128}
          max={roomOutputMax}
          unit={t('common.tokens')}
          change={(maxTokens) => edit({ maxTokens })}
        />
        <label className="field" data-scope-target="maxTokens">
          {t('session.output.manualTokens')}
          <input
            className="room-output-limit"
            type="number"
            min={128}
            max={roomCaps.maxOutput}
            value={prefs.maxTokens || ''}
            onChange={(e) => edit({ maxTokens: Number(e.currentTarget.value) })}
          />
        </label>
        <small>
          {roomCaps.maxOutput === undefined
            ? t('session.output.unknownMaximum')
            : t('session.output.allowedMaximum', roomCaps.maxOutput.toLocaleString(locale()))}
          {info.contextWindow !== undefined &&
            roomCaps.maxInput !== undefined &&
            t('session.output.remainingInput', roomCaps.maxInput.toLocaleString(locale()))}
        </small>
        {(prefs.maxTokens < 128 || prefs.maxTokens > roomOutputMax) && (
          <small className="error">{t('session.output.invalidLimit')}</small>
        )}
        {room.lastAnswerTokens && (
          <small>
            {t('session.output.latestReply')}
            <b>
              {room.lastAnswerTokens.estimated ? t('context.cache.approximate') : ''}
              {t('common.tokenCount', room.lastAnswerTokens.count.toLocaleString(locale()))}
            </b>
            {t('session.output.excludesReasoning')}
          </small>
        )}
        <RoomReasoning prefs={prefs} settings={settings} edit={edit} />
        {reasoningBudget !== undefined && (
          <small className={reasoningBudget >= prefs.maxTokens ? 'error' : undefined}>
            {t('session.output.globalReasoningBudget', reasoningBudget.toLocaleString(locale()))}
            {reasoningBudget >= prefs.maxTokens && t('session.output.insufficientReasoningBudget')}
          </small>
        )}
        {settings.chat.provider === 'openrouter' && (
          <div className="sp-stack">
            <small>{t('session.output.costWarning')}</small>
            {prefs.maxTokens < 8000 && roomOutputMax >= 8000 && (reasoningBudget ?? 0) < 8000 && (
              <button type="button" className="secondary" onClick={() => edit({ maxTokens: 8000 })}>
                {t('session.output.raiseTokenLimit')}
              </button>
            )}
          </div>
        )}
        {fixedTemperature ? (
          <small data-scope-target="temperature">{t('session.output.useModelTemperature')}</small>
        ) : (
          <Slider
            label={t('session.output.temperature')}
            target="temperature"
            source="room"
            value={prefs.temperature}
            max={2}
            step={0.01}
            change={(temperature) => edit({ temperature })}
          />
        )}
        <Slider
          label={t('session.output.loreBudget')}
          target="loreBudget"
          source="workCopy"
          value={prefs.loreBudget}
          max={32000}
          unit={t('session.output.characterUnit')}
          change={(loreBudget) => edit({ loreBudget })}
        />
        <ConditionalSettings lore={lore} prompt={prompt} prefs={prefs} edit={edit} />
        <Disclosure
          title={t('session.output.guidance')}
          icon={<FilePenLine size={15} />}
          value={t('session.shortcuts.thisChat')}
        >
          <TextBox
            label={t('session.output.guidance')}
            target="guidance"
            rows={6}
            placeholder={t('session.output.guidancePlaceholder')}
            value={prefs.guidance}
            change={(guidance) => edit({ guidance })}
          />
        </Disclosure>
      </div>
      <div className="sp-label">{t('session.output.replySettings')}</div>
      <div className="sp-card">
        <Toggle
          label={t('session.output.preventImpersonation')}
          target="noImpersonation"
          source="room"
          hint={t('session.output.impersonationHint')}
          checked={prefs.noImpersonation}
          change={(noImpersonation) => edit({ noImpersonation })}
        />
      </div>
    </>
  )
}
