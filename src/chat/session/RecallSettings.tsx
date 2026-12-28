import { t, type MessageKey } from '../../i18n/index.ts'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import { completedTurns } from '../../../shared/types.ts'
import {
  defaultChunkTurns,
  defaultRecall,
  defaultSearchMode,
  defaultSensitivity,
  maxOnceTurns,
  maxRecallTurns,
  recallPresets,
} from '../../../shared/defaults.ts'
import { Slider } from './SessionControls.tsx'
import { ScopeBadge } from './ScopeBadge.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

const presetLabels = [
  'memory.compactPreset',
  'common.default',
  'memory.spaciousPreset',
] as const satisfies readonly MessageKey[]

const searchModes = () =>
  [
    ['off', t('common.disabled')],
    ['keyword', t('common.keywords')],
    ['hybrid', t('context.recall.hybridMode')],
  ] as const

function rangeLabel(end: number, count: number) {
  if (end <= 0) return t('session.recall.noTurns')
  if (!count) return t('common.disabled')
  const start = Math.max(1, end - count + 1)
  return start === end ? t('chat.turn', end) : t('session.recall.turnRange', start, end)
}

export function RecallSettings({ room, prefs, settings, edit }: Omit<RoomSettingsEditor, 'link'>) {
  const recall = prefs.recall ?? defaultRecall
  const chunkTurns = prefs.chunkTurns ?? defaultChunkTurns
  const sensitivity = prefs.sensitivity ?? defaultSensitivity
  const turns = completedTurns(room.messages)
  const previous = turns - prefs.historyTurns
  const older = previous - chunkTurns
  const paused = prefs.historyTurns === 0
  const searchMode = paused || !recall.enabled ? 'off' : (prefs.searchMode ?? defaultSearchMode)
  // Turning automatic search off must not overwrite its stored limit.
  const maxResults = recall.enabled ? maxRecallTurns : maxOnceTurns
  const results = Math.min(recall.limit, maxResults)
  const model = activeModel(settings, 'chat')
  return (
    <>
      <div className="sp-options" role="group" aria-label={t('session.recall.rangeAndSensitivity')}>
        {recallPresets.map(({ historyTurns, chunkTurns: chunks, sensitivity: level, limit }, index) => (
          <button
            type="button"
            key={presetLabels[index]}
            aria-pressed={
              prefs.historyTurns === historyTurns &&
              chunkTurns === chunks &&
              sensitivity === level &&
              recall.limit === limit
            }
            onClick={() =>
              edit({ historyTurns, chunkTurns: chunks, sensitivity: level, recall: { ...recall, limit } })
            }
          >
            {t(presetLabels[index])}
          </button>
        ))}
      </div>
      <div className="sp-card sp-recall" role="group" aria-label={t('session.recall.nextReplyScope')}>
        <Slider
          label={t('session.recall.recentMessages')}
          value={prefs.historyTurns}
          max={100}
          unit={t('context.recall.turnUnit')}
          detail={rangeLabel(turns, prefs.historyTurns)}
          change={(historyTurns) => edit({ historyTurns })}
        />
        <Slider
          label={t('session.recall.previousChunks')}
          value={chunkTurns}
          max={100}
          unit={t('context.recall.turnUnit')}
          detail={paused ? t('session.recall.paused') : rangeLabel(previous, chunkTurns)}
          disabled={paused}
          change={(chunkTurns) => edit({ chunkTurns })}
        />
        <div
          className="sp-search-mode"
          data-scope-target="searchMode"
          role="group"
          aria-label={t('session.recall.searchOlderChunks')}
          aria-describedby="sp-mode-hint"
        >
          <span>
            {t('session.recall.autoSearch')}
            <ScopeBadge />
          </span>
          <div className="sp-options">
            {searchModes().map(([mode, label]) => (
              <button
                type="button"
                key={mode}
                disabled={paused}
                aria-pressed={mode === searchMode}
                onClick={() => {
                  if (mode !== searchMode)
                    edit({
                      recall: { ...recall, enabled: mode !== 'off' },
                      ...(mode !== 'off' && { searchMode: mode }),
                    })
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <small id="sp-mode-hint">
          {paused
            ? t('session.recall.keepPinned')
            : searchMode === 'off'
              ? t('session.recall.keepSelected')
              : searchMode === 'keyword'
                ? t('session.recall.keywordHint')
                : t('session.recall.hybridHint')}
        </small>
        {!paused && (
          <Slider
            label={recall.enabled ? t('common.searchResults') : t('context.recall.manualSelection')}
            value={results}
            min={1}
            max={maxResults}
            display={t('session.recall.maxTurns', results)}
            detail={
              !recall.enabled
                ? t('chat.thisReplyOnly')
                : older > 0
                  ? t('session.recall.withinRange', rangeLabel(older, older))
                  : t('session.recall.noTurns')
            }
            change={(limit) => edit({ recall: { ...recall, limit } })}
          />
        )}
        <Slider
          label={t('session.recall.sensitivity')}
          value={sensitivity}
          max={100}
          display={sensitivity + '%'}
          description="sp-sensitivity-hint"
          disabled={paused || !recall.enabled}
          change={(sensitivity) => edit({ sensitivity })}
        />
        <small id="sp-sensitivity-hint">{t('session.recall.sensitivityHint')}</small>
      </div>
      <small>
        {t('session.recall.inputLimitHint')}
        {!runsLocally(model) && t('session.recall.externalCostHint')}
      </small>
    </>
  )
}
