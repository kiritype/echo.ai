import { t, locale, localizeMessage } from '../i18n/index.ts'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight, Download, FileUp, RotateCcw } from 'lucide-react'
import { cacheModels } from '../../shared/models/modelCatalog.ts'
import type { Bot, Prefs, Settings } from '../../shared/types.ts'
import { intervalLabel } from '../chat/memory/memorySchedule.ts'
import { downloadJSON } from '../shared/api/files.ts'
import { Modal } from '../shared/ui/Modal.tsx'
import {
  globalPatch,
  globalValues,
  parseSettingsFile,
  roomPatch,
  roomValues,
  selectValues,
  settingsFileLimit,
  writeSettingsFile,
  type SettingKey,
  type SettingsValues,
} from './settingsFile.ts'
import './SettingsTransfer.css'

type Target = { settings: Settings; disabled?: boolean } & (
  | {
      scope: 'global'
      catalogs: Parameters<typeof cacheModels>[1]
      edit: (patch: ReturnType<typeof globalPatch>) => void
    }
  | {
      scope: 'room'
      prefs: Prefs
      work?: Bot['roomDefaults']
      edit: (patch: Partial<Prefs>) => void
    }
)
type Group = [string, [SettingKey, string, string?][]]
const globalFields = (): Group[] => [
  [
    t('context.preview.chatGeneration'),
    [
      ['contextSize', t('context.budget.inputLimit'), t('common.tokens')],
      ['maxTokens', t('session.output.totalLimit'), t('common.tokens')],
      ['temperature', t('session.output.temperature')],
    ],
  ],
  [
    t('common.memoryAndRelationships'),
    [
      ['memorySize', t('settings.fields.memoryInputLimit'), t('common.tokens')],
      ['memoryMaxTokens', t('settings.fields.memoryOutputLimit'), t('common.tokens')],
      ['memoryTemperature', t('settings.fields.memoryTemperature')],
      ['interval', t('settings.fields.updateInterval')],
    ],
  ],
  [
    t('settings.cost.title'),
    [
      ['currency', t('settings.fields.displayCurrency')],
      ['exchangeRate', t('settings.fields.exchangeRate'), t('usage.wonSuffix')],
      ['extraPercent', t('settings.fields.extraPercent'), '%'],
    ],
  ],
  [t('session.general.labs'), [['namesakes', t('program.distinguishNamesakes')]]],
]
const roomFields = (): Group[] => [
  [
    t('session.tabs.inputOutput'),
    [
      ['inputLimit', t('context.budget.inputLimit'), t('common.tokens')],
      ['maxTokens', t('session.output.totalLimit'), t('common.tokens')],
      ['temperature', t('session.output.temperature')],
      ['loreBudget', t('session.output.loreBudget'), t('session.output.characterUnit')],
    ],
  ],
  [
    t('common.memoryAndRelationships'),
    [
      ['memoryInterval', t('settings.fields.updateInterval')],
      ['historyTurns', t('settings.fields.recentMessages'), t('context.recall.turnUnit')],
      ['chunkTurns', t('session.recall.previousChunks'), t('context.recall.turnUnit')],
      ['recallEnabled', t('session.recall.searchOlderChunks')],
      ['recallLimit', t('settings.fields.recallLimit'), t('context.recall.turnUnit')],
      ['sensitivity', t('session.recall.sensitivity'), '%'],
      ['searchMode', t('settings.fields.searchMode')],
      ['recallBudget', t('session.memory.recallBudget'), t('common.tokens')],
      ['factLimit', t('session.memory.additionalFacts'), t('library.sessionCountSuffix')],
      ['summaryLength', t('settings.fields.summaryLength'), t('session.output.characterUnit')],
    ],
  ],
  [
    t('session.tabs.readingShort'),
    [
      ['fontFamily', t('session.reading.font')],
      ['fontSize', t('session.reading.fontSize'), 'px'],
      ['lineHeight', t('session.reading.lineSpacing')],
      ['paragraphSpacing', t('session.reading.paragraphSpacing'), 'em'],
      ['dialogue', t('session.reading.highlightDialogue')],
      ['textColor', t('settings.fields.textColor')],
      ['dialogueColor', t('settings.fields.dialogueColor')],
      ['thoughtColor', t('settings.fields.thoughtColor')],
      ['speakerFormat', t('settings.fields.speakerFormat')],
    ],
  ],
]
const names = () =>
  new Map([
    ['pretendard', t('settings.font.pretendard')],
    ['system', t('settings.font.system')],
    ['serif', t('settings.font.serif')],
    ['keyword', t('common.keywords')],
    ['hybrid', t('context.recall.hybridMode')],
  ])
const modes = () =>
  [
    ['export', t('common.export')],
    ['import', t('common.import')],
    ['reset', t('settings.prompts.restoreDefaults')],
  ] as const
type Mode = ReturnType<typeof modes>[number][0]

function label(settings: Settings, key: SettingKey, value: SettingsValues[SettingKey], unit = '') {
  if (value === undefined)
    return key === 'inputLimit' ? t('settings.defaults.otherModel') : t('settings.defaults.sharedChatModel')
  if (value === null) {
    if (key === 'inputLimit')
      return t('settings.defaults.globalTokens', settings.contextSize.toLocaleString(locale()))
    if (key === 'memoryInterval') return t('settings.defaults.globalValue', intervalLabel(settings.interval))
    if (key === 'speakerFormat') return t('settings.defaults.inheritStory')
    return t('settings.defaults.themeColor')
  }
  if (typeof value === 'boolean') return value ? t('context.search.enabled') : t('common.off')
  if (typeof value === 'number') {
    if (key === 'interval' || key === 'memoryInterval') return intervalLabel(value)
    const separator = locale() === 'en-US' && /^[a-z]/i.test(unit) ? ' ' : ''
    return value.toLocaleString(locale()) + separator + unit
  }
  return names().get(value) ?? (value || t('common.off'))
}

function Selection({
  title,
  keys,
  selected,
  change,
}: {
  title: string
  keys: SettingKey[]
  selected: SettingKey[]
  change: (keys: SettingKey[]) => void
}) {
  const count = keys.filter((key) => selected.includes(key)).length
  return (
    <label className="transfer-group">
      <input
        type="checkbox"
        checked={count === keys.length}
        ref={(input) => {
          if (input) input.indeterminate = count > 0 && count < keys.length
        }}
        onChange={(e) =>
          change(
            e.target.checked
              ? [...new Set([...selected, ...keys])]
              : selected.filter((key) => !keys.includes(key)),
          )
        }
      />
      {title}
      <small>
        {count} / {keys.length}
      </small>
    </label>
  )
}

function TransferBody({ target, mode, close }: { target: Target; mode: Mode; close: () => void }) {
  const { scope, settings } = target
  const file = useRef<HTMLInputElement>(null)
  const [imported, setImported] = useState<SettingsValues>()
  const [selected, change] = useState<SettingKey[]>([])
  const [reading, setReading] = useState(false)
  const [error, report] = useState('')
  const values = (reset: boolean) =>
    target.scope === 'global'
      ? globalValues(settings, reset)
      : roomValues(settings, target.prefs, target.work, reset)
  const current = values(false)
  const candidate = mode === 'import' ? (imported ?? {}) : mode === 'reset' ? values(true) : current
  const groups = scope === 'global' ? globalFields() : roomFields()
  const available = groups
    .flatMap(([, rows]) => rows.map(([key]) => key))
    .filter((key) => candidate[key] !== undefined)
  const keys = available.filter((key) => selected.includes(key))
  const exporting = mode === 'export'
  const changes = keys.filter((key) => candidate[key] !== current[key]).length

  async function load(source: File) {
    report('')
    setImported(undefined)
    change([])
    setReading(true)
    try {
      if (source.size > settingsFileLimit) throw new Error(t('settings.transfer.fileTooLarge'))
      const parsed = parseSettingsFile(scope, await source.text())
      setImported(parsed)
      change(Object.keys(parsed) as SettingKey[])
    } catch (err) {
      report(err instanceof Error ? localizeMessage(err.message) : t('settings.transfer.readFailed'))
    } finally {
      setReading(false)
    }
  }

  let apply: (() => void) | undefined
  let warning = error
  if (keys.length) {
    try {
      const selection = selectValues(candidate, keys)
      if (exporting) {
        const json = writeSettingsFile(scope, selection)
        apply = () => downloadJSON('echo', scope + '-settings', json)
      } else if (target.scope === 'global') {
        const modelCatalog = cacheModels(settings, target.catalogs)
        const patch = globalPatch({ ...settings, modelCatalog }, selection)
        apply = () => target.edit(patch)
      } else {
        const patch = roomPatch(settings, target.prefs, selection)
        apply = () => target.edit(patch)
      }
    } catch (err) {
      warning = err instanceof Error ? localizeMessage(err.message) : t('settings.transfer.checkSelection')
    }
  }

  return (
    <>
      <p className="hint">
        {exporting
          ? t('settings.transfer.exportHint')
          : mode === 'import'
            ? t('settings.transfer.importHint')
            : scope === 'global'
              ? t('settings.transfer.resetGlobalHint')
              : t('settings.transfer.resetRoomHint')}
        {scope === 'global' && !settings.separate && t('settings.transfer.sharedModelHint')}
        {mode === 'import' && scope === 'room' && t('settings.transfer.roomInputHint')}
      </p>
      {mode === 'import' && (
        <>
          <input
            ref={file}
            type="file"
            hidden
            accept=".json,application/json"
            onChange={(e) => {
              const source = e.target.files?.[0]
              e.target.value = ''
              if (source) void load(source)
            }}
          />
          <button
            type="button"
            className="secondary"
            disabled={reading}
            onClick={() => file.current?.click()}
          >
            <FileUp size={16} />
            {reading
              ? t('settings.transfer.reading')
              : imported
                ? t('settings.transfer.replaceFile')
                : t('settings.transfer.chooseFile')}
          </button>
        </>
      )}
      {available.length > 0 && (
        <>
          <div className="row">
            <Selection title={t('common.selectAll')} keys={available} selected={keys} change={change} />
            <span className="spacer" />
            <small>
              {exporting ? t('settings.transfer.currentValue') : t('settings.transfer.valueComparison')}
            </small>
          </div>
          <div className="transfer-list">
            {groups.map(([title, rows]) => {
              const availableRows = rows.filter(([key]) => available.includes(key))
              return (
                availableRows.length > 0 && (
                  <section key={title} aria-label={title}>
                    <Selection
                      title={title}
                      keys={availableRows.map(([key]) => key)}
                      selected={keys}
                      change={change}
                    />
                    {availableRows.map(([key, title, unit]) => (
                      <label className="transfer-row" key={key}>
                        <input
                          type="checkbox"
                          checked={keys.includes(key)}
                          onChange={(e) =>
                            change(e.target.checked ? [...keys, key] : keys.filter((id) => id !== key))
                          }
                        />
                        <span>{title}</span>
                        <span>
                          {label(settings, key, current[key], unit)}
                          {!exporting &&
                            (current[key] === candidate[key] ? (
                              t('settings.transfer.unchanged')
                            ) : (
                              <strong> → {label(settings, key, candidate[key], unit)}</strong>
                            ))}
                        </span>
                      </label>
                    ))}
                  </section>
                )
              )
            })}
          </div>
          {!exporting && (
            <small role="status">
              {t(
                'settings.transfer.pendingChanges',
                changes,
                scope === 'global' ? t('globalSettings.save') : t('session.panel.saveRoom'),
              )}
            </small>
          )}
        </>
      )}
      {warning && (
        <p className="error" role="alert">
          {warning}
        </p>
      )}
      <div className="actions">
        <button type="button" className="secondary" onClick={close}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!apply || target.disabled || (!exporting && changes === 0)}
          onClick={() => {
            if (apply) {
              apply()
              close()
            }
          }}
        >
          {exporting && <Download size={16} />}
          {exporting ? t('common.exportJson') : t('settings.transfer.applyToDraft')}
        </button>
      </div>
    </>
  )
}

export function SettingsTransfer(target: Target) {
  const [mode, setMode] = useState<Mode>()
  const close = () => setMode(undefined)
  return (
    <>
      {target.scope === 'global' ? (
        <div className="stack">
          {modes().map(([id, title]) => {
            const [Icon, hint] = (
              {
                export: [Download, 'settings.transfer.exportHint'],
                import: [FileUp, 'settings.transfer.importHint'],
                reset: [RotateCcw, 'settings.transfer.resetGlobalHint'],
              } as const
            )[id]
            return (
              <section key={id} className="ai-card ai-line">
                <button
                  type="button"
                  className="secondary"
                  disabled={target.disabled}
                  onClick={() => setMode(id)}
                >
                  <Icon size={16} />
                  {title}
                </button>
                <small>{t(hint)}</small>
              </section>
            )
          })}
        </div>
      ) : (
        <button
          type="button"
          className="secondary transfer-open"
          disabled={target.disabled}
          onClick={() => setMode('export')}
        >
          <ArrowLeftRight size={16} />
          {t('settings.transfer.title')}
        </button>
      )}
      {mode &&
        createPortal(
          <Modal
            title={
              target.scope === 'global'
                ? t('settings.transfer.manageGlobal')
                : t('settings.transfer.manageRoom')
            }
            width={580}
            close={close}
          >
            <div className="settings-transfer">
              <div className="tabs" role="group" aria-label={t('settings.transfer.mode')}>
                {modes().map(([id, title]) => (
                  <button
                    type="button"
                    key={id}
                    className={mode === id ? 'active' : ''}
                    aria-pressed={mode === id}
                    onClick={() => setMode(id)}
                  >
                    {title}
                  </button>
                ))}
              </div>
              <TransferBody key={mode} target={target} mode={mode} close={close} />
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}
