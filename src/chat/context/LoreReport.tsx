import { t, locale } from '../../i18n/index.ts'
import { ChevronDown } from 'lucide-react'
import {
  loreCounts,
  type LoreExclusion,
  type LoreReport,
  type LoreTrigger,
} from '../../../shared/chat/tokenReceipt.ts'

const number = (n: number) => n.toLocaleString(locale())
const triggers = (): Record<LoreTrigger, [string, string]> => ({
  always: [t('library.alwaysInclude'), t('context.lore.alwaysIncluded')],
  input: [t('usage.currentInput'), t('context.lore.inputMatch')],
  history: [t('context.lore.previousChat'), t('context.lore.historyMatch')],
  opening: [t('common.openingScene'), t('context.lore.openingMatch')],
  state: [t('context.lore.statusPanel'), t('context.lore.statusMatch')],
  inverse: [t('context.lore.noMatch'), t('context.lore.noMatchHint')],
  session: [t('context.lore.sessionAdded'), t('context.lore.sessionAddedHint')],
})
const exclusions = (): Record<LoreExclusion, [string, string]> => ({
  sessionCondition: [t('context.lore.sessionExcluded'), t('context.lore.sessionExcludedHint')],
  loreBudget: [t('context.lore.characterLimit'), t('context.lore.characterLimitExceeded')],
  context: [t('context.budget.inputLimit'), t('context.lore.insufficientTokens')],
  group: [t('context.lore.groupPriority'), t('context.lore.groupPriorityHint')],
  dependency: [t('context.lore.missingDependency'), t('context.lore.dependencyHint')],
  duplicate: [t('context.lore.duplicate'), t('context.lore.duplicateHint')],
  empty: [t('context.lore.emptyContent'), t('context.lore.emptyHint')],
  condition: [t('context.lore.checkCondition'), t('context.lore.invalidCondition')],
  variable: [t('context.lore.checkVariables'), t('context.lore.variablesHint')],
  position: [t('context.lore.checkPosition'), t('context.lore.supportedPositions')],
  bothBudgets: [t('context.lore.combinedLimits'), t('context.lore.combinedLimitsExceeded')],
})

type Entry = LoreReport['included'][number] | LoreReport['excluded'][number]

function ReportRow({ entry, order }: { entry: Entry; order?: number }) {
  const [trigger, detail] = triggers()[entry.trigger]
  const excluded = 'reason' in entry ? exclusions()[entry.reason] : undefined
  return (
    <li>
      <details className="lore-report-entry">
        <summary>
          {order !== undefined && (
            <span className="lore-report-order" aria-hidden="true">
              {number(order)}
            </span>
          )}
          <span className="lore-report-label">
            <bdi>{entry.title || t('common.unnamed')}</bdi>
            <span className="lore-report-meta">
              {entry.linked && (
                <span className="lore-report-linked">{t('context.lore.linkedCharacter')}</span>
              )}
              <span>{excluded ? excluded[0] : trigger}</span>
              {'tokens' in entry && <span>{t('context.lore.approximateTokens', number(entry.tokens))}</span>}
            </span>
          </span>
          <ChevronDown size={15} aria-hidden="true" />
        </summary>
        <div className="lore-report-info">
          {excluded && (
            <p>
              <b>{t('context.lore.exclusionReason')}</b> · {excluded[1]}
            </p>
          )}
          {!(entry.trigger === 'session' && 'reason' in entry && entry.reason === 'sessionCondition') && (
            <p>{detail}</p>
          )}
          <div className="lore-report-meta">
            {entry.chars !== undefined && <span>{t('context.lore.bodyLength', number(entry.chars))}</span>}
            {entry.group && (
              <span>
                {t('context.lore.groupPrefix')}
                <bdi>{entry.group}</bdi>
              </span>
            )}
            {entry.dependencies !== undefined && (
              <span>{t('context.lore.dependencyCount', number(entry.dependencies))}</span>
            )}
          </div>
        </div>
      </details>
    </li>
  )
}

export function LoreReportPanel({
  report,
  preview = false,
  expanded = false,
  failed = false,
}: {
  report?: LoreReport
  preview?: boolean
  expanded?: boolean
  failed?: boolean
}) {
  if (!report) return <p className="hint">{t('context.lore.noRecord')}</p>
  const { count, linked, excluded } = loreCounts(report)
  const tokens = report.included.reduce((sum, item) => sum + item.tokens, 0)
  const chars = report.included.every((item) => item.chars !== undefined)
    ? report.included.reduce((sum, item) => sum + (item.chars ?? 0), 0)
    : undefined
  return (
    <details className="lore-report" open={expanded}>
      <summary>
        <span className="lore-report-label">
          <strong>
            {preview
              ? t('context.lore.plannedEntries')
              : failed
                ? t('context.lore.failedRequestEntries')
                : t('context.lore.replyEntries')}
          </strong>
          <span className="lore-report-meta">
            <span>{t('context.lore.regularCount', number(count))}</span>
            {linked > 0 && (
              <span className="lore-report-linked">{t('context.lore.linkedCount', number(linked))}</span>
            )}
            <span>{t('context.lore.approximateTokens', number(tokens))}</span>
          </span>
        </span>
        <ChevronDown size={17} aria-hidden="true" />
      </summary>
      <div className="lore-report-list">
        <div className="lore-report-caption">
          {report.included.length
            ? t('context.lore.inputOrder')
            : preview
              ? t('context.lore.nonePlanned')
              : t('context.lore.noneIncluded')}
          {report.budget !== undefined && (
            <span>
              {chars !== undefined
                ? t('context.lore.bodyUsage', number(chars))
                : t('context.lore.limitPrefix')}
              {t('common.characterCount', number(report.budget))}
            </span>
          )}
        </div>
        {!!report.included.length && (
          <ol aria-label={t('context.lore.insertionOrder')}>
            {report.included.map((entry, i) => (
              <ReportRow key={entry.id} entry={entry} order={i + 1} />
            ))}
          </ol>
        )}
        {excluded > 0 && (
          <details className="lore-report-excluded">
            <summary>
              <span>
                {preview ? t('context.lore.plannedExclusions') : t('context.lore.excludedEntries')}
                {t('context.lore.entryCount', number(excluded))}
              </span>
              <ChevronDown size={15} aria-hidden="true" />
            </summary>
            <ul>
              {report.excluded.map((entry) => (
                <ReportRow key={entry.id} entry={entry} />
              ))}
            </ul>
          </details>
        )}
      </div>
    </details>
  )
}
