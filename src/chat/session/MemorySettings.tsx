import { t, locale, providerName } from '../../i18n/index.ts'
import { BookOpen, Network } from 'lucide-react'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import { defaultRecall, memoryInterval, type Bot } from '../../../shared/types.ts'
import { workTitleParticipant } from '../../../shared/characters/people.ts'
import { PinnedTurns, type PinnedTurnActions } from '../messages/PinnedTurns.tsx'
import { intervalLabel, memoryGap, pendingTurns } from '../memory/memorySchedule.ts'
import { Disclosure, Slider, TextBox, Toggle } from './SessionControls.tsx'
import { RecallSettings } from './RecallSettings.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

function MemorySchedule({ room, prefs, settings, edit }: Omit<RoomSettingsEditor, 'link'>) {
  const interval = memoryInterval(prefs, settings)
  const pending = pendingTurns(room)
  const gap = memoryGap(pending, prefs.historyTurns, interval)
  const model = activeModel(settings, 'memory')
  const local = runsLocally(model)
  const changed = prefs.memoryInterval !== room.prefs.memoryInterval
  const until = interval - pending
  const choices = [
    { label: t('navigation.settings'), value: undefined },
    { label: t('memory.everyTurn'), value: 1 },
    { label: t('common.manual'), value: 0 },
  ]
  return (
    <div className="sp-card sp-schedule">
      <div className="sp-options" role="group" aria-label={t('session.schedule.updateMode')}>
        {choices.map(({ label, value }) => (
          <button
            key={label}
            type="button"
            aria-pressed={prefs.memoryInterval === value}
            onClick={() => {
              if (prefs.memoryInterval !== value) edit({ memoryInterval: value })
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <Slider
        label={t('session.schedule.autoInterval')}
        target="memoryInterval"
        source={prefs.memoryInterval === undefined ? 'shared' : 'room'}
        value={interval}
        max={100}
        display={intervalLabel(interval)}
        change={(memoryInterval) => edit({ memoryInterval })}
      />
      <small>
        {changed && t('session.schedule.afterSave')}
        {prefs.memoryInterval === undefined
          ? t('session.schedule.useGlobal')
          : t('session.schedule.roomOnly')}
        {' · '}
        {interval === 0
          ? t('session.schedule.manualOnly')
          : until <= 1
            ? t('session.schedule.afterNextReply')
            : t('session.schedule.turnsUntilUpdate', until)}
      </small>
      {gap && <small className="sp-gap-note">{gap}</small>}
      <small>
        {providerName(model.provider)} · {model.model || t('common.modelNotSet')}
        <br />
        {t('session.schedule.extraRequest')}
        {!local && t('session.schedule.externalCostWarning')}
      </small>
    </div>
  )
}

function PromptOverride({
  target,
  label,
  shared,
  value,
  change,
}: {
  target: 'memoryPromptOverride' | 'relationPromptOverride'
  label: string
  shared: string
  value: string | null
  change: (value: string | null) => void
}) {
  const local = value != null
  const source = local ? t('session.instructions.overrideHere') : t('session.schedule.useGlobal')
  return (
    <div className="sp-prompt" data-scope-target={target}>
      <Toggle
        label={label}
        source={local ? 'room' : 'shared'}
        checked={local}
        change={(enabled) => change(enabled ? shared : null)}
        hint={
          (value ?? shared).trim()
            ? source
            : local
              ? t('session.instructions.omitHere')
              : t('session.instructions.missingGlobal')
        }
      />
      {local && (
        <TextBox
          label={label}
          value={value}
          max={30000}
          rows={6}
          placeholder={t('session.instructions.blankMeansOmit')}
          change={change}
        />
      )}
    </div>
  )
}

type Props = RoomSettingsEditor & {
  bot: Bot
  pinnedTurns?: PinnedTurnActions
  locked?: boolean
  dirty: boolean
}

export function MemorySettings({
  room,
  bot,
  prefs,
  settings,
  edit,
  link,
  pinnedTurns,
  locked,
  dirty,
}: Props) {
  const defaultTitle = workTitleParticipant(bot.title, {}, bot.characters)
  return (
    <div className="sp-memory">
      <div className="sp-memory-links">
        {link('memory', t('memory.manage'), <BookOpen size={16} />)}
        {link('relations', t('relationship.personMap'), <Network size={16} />)}
        {pinnedTurns && (
          <PinnedTurns room={room} settings={settings} locked={locked} dirty={dirty} {...pinnedTurns} />
        )}
      </div>
      <div className="sp-card sp-stack">
        <Toggle
          label={t('session.cast.autoRegister')}
          target="autoRegisterCharacters"
          source="room"
          checked={prefs.autoRegisterCharacters !== false}
          change={(autoRegisterCharacters) => edit({ autoRegisterCharacters })}
          hint={t('session.cast.autoRegisterHint')}
        />
        <span>
          {t('session.cast.storyTitleParticipant')}
          <ScopeBadge source={prefs.useWorkTitle == null ? 'default' : 'room'} />
        </span>
        <div className="sp-options" role="group" aria-label={t('session.cast.storyTitleParticipant')}>
          {[
            { label: t('session.cache.automatic'), value: undefined },
            { label: t('common.enabled'), value: true },
            { label: t('session.cast.exclude'), value: false },
          ].map(({ label, value }) => (
            <button
              key={label}
              type="button"
              aria-pressed={prefs.useWorkTitle === value}
              onClick={() => edit({ useWorkTitle: value })}
            >
              {label}
            </button>
          ))}
        </div>
        <small>
          {t('session.cast.automaticTitlePrefix')}
          {defaultTitle ? t('session.cast.titleIncluded') : t('session.cast.titleExcluded')}
          {t('session.cast.distinguishRegistered')}
        </small>
      </div>
      <RecallSettings room={room} prefs={prefs} settings={settings} edit={edit} />
      <div className="sp-memory-more">
        <Disclosure
          title={t('session.memory.limitsAndLength')}
          value={t(
            'session.memory.tokenAndCharacterCounts',
            (prefs.recall ?? defaultRecall).budget.toLocaleString(locale()),
            prefs.summaryLength,
          )}
        >
          <Slider
            label={t('session.memory.recallBudget')}
            value={(prefs.recall ?? defaultRecall).budget}
            min={256}
            max={16384}
            step={256}
            unit={t('common.tokens')}
            change={(budget) => edit({ recall: { ...(prefs.recall ?? defaultRecall), budget } })}
          />
          <small>
            {t('session.memory.recallBudgetHint')}
            {prefs.historyTurns > 0 && (prefs.recall ?? defaultRecall).enabled && (
              <>
                {t('session.memory.balancedKeywords', prefs.historyTurns)}
                {prefs.searchMode !== 'keyword' && t('session.memory.fallbackToKeywords')}
              </>
            )}
          </small>
          <Slider
            label={t('session.memory.additionalFacts')}
            value={prefs.factLimit}
            max={100}
            unit={t('library.sessionCountSuffix')}
            change={(factLimit) => edit({ factLimit })}
          />
          <small>{t('session.memory.pinnedFactsPriority')}</small>
          <span>{t('session.memory.chunkSummaryLength')}</span>
          <div className="sp-options" role="group" aria-label={t('session.memory.chunkSummaryLength')}>
            {[200, 300, 500, 1000].map((length) => (
              <button
                key={length}
                type="button"
                aria-pressed={prefs.summaryLength === length}
                onClick={() => edit({ summaryLength: length })}
              >
                {t('common.characterCount', length.toLocaleString(locale()))}
              </button>
            ))}
          </div>
        </Disclosure>
        <Disclosure
          title={t('session.memory.update')}
          value={t(
            'session.memory.pendingTurns',
            intervalLabel(memoryInterval(prefs, settings)),
            pendingTurns(room),
          )}
        >
          <MemorySchedule room={room} prefs={prefs} settings={settings} edit={edit} />
        </Disclosure>
        <Disclosure
          title={t('session.instructions.summaryAndRelations')}
          value={
            prefs.memoryPromptOverride != null || prefs.relationPromptOverride != null || !!prefs.summaryGuide
              ? t('session.instructions.customizeHere')
              : t('navigation.settings')
          }
        >
          <small>{t('session.instructions.overrideHint')}</small>
          <div className="sp-card sp-prompts">
            <PromptOverride
              target="memoryPromptOverride"
              label={t('session.instructions.memoryPrompt')}
              shared={settings.memoryPrompt}
              value={prefs.memoryPromptOverride}
              change={(memoryPromptOverride) => edit({ memoryPromptOverride })}
            />
            <PromptOverride
              target="relationPromptOverride"
              label={t('session.instructions.relationshipPrompt')}
              shared={settings.relationPrompt}
              value={prefs.relationPromptOverride}
              change={(relationPromptOverride) => edit({ relationPromptOverride })}
            />
          </div>
          <span>
            {t('memory.extraInstructions')}
            <ScopeBadge source="workCopy" />
          </span>
          <TextBox
            target="summaryGuide"
            label={t('memory.extraInstructions')}
            placeholder={t('session.instructions.summaryExample')}
            max={2000}
            rows={4}
            value={prefs.summaryGuide}
            change={(summaryGuide) => edit({ summaryGuide })}
          />
        </Disclosure>
      </div>
    </div>
  )
}
