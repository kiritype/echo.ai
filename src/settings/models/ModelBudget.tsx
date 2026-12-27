import { t, locale } from '../../i18n/index.ts'
import type { ModelInfo } from '../../../shared/types.ts'
import { costUsd, limits } from '../../../shared/models/modelCatalog.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { InputBudget } from '../../chat/context/InputBudget.tsx'

const format = (n?: number) => n?.toLocaleString(locale()) ?? t('common.unknown')
export function ModelBudget({
  info,
  input,
  output,
  local,
  change,
}: {
  info: ModelInfo
  input: number
  output: number
  local: boolean
  change: (value: number) => void
}) {
  const { maxInput, maxOutput } = limits(info, output)
  const { money, detail, basis } = useCostDisplay()
  const { rates } = info
  const valid =
    Number.isSafeInteger(input) &&
    input >= 1024 &&
    Number.isSafeInteger(output) &&
    output >= 128 &&
    input <= (maxInput ?? Infinity) &&
    output <= (maxOutput ?? Infinity)
  const amount = valid ? costUsd(rates, { input, output }) : undefined
  const picks = [16384, 32768, 65536, 131072].filter((n) => n < (maxInput ?? 0))
  return (
    <div className="model-budget">
      <dl>
        {info.contextWindow !== undefined && (
          <div>
            <dt>{t('model.limits.contextWindow')}</dt>
            <dd>{format(info.contextWindow)}</dd>
          </div>
        )}
        <div>
          <dt>{info.contextWindow ? t('model.limits.availableInput') : t('model.limits.maxInput')}</dt>
          <dd>{format(maxInput)}</dd>
        </div>
        <div>
          <dt>{t('model.limits.maxOutput')}</dt>
          <dd>{format(info.maxOutput)}</dd>
        </div>
        {maxOutput !== undefined && maxOutput !== info.maxOutput && (
          <div>
            <dt>{t('model.limits.adjustableOutput')}</dt>
            <dd>{format(maxOutput)}</dd>
          </div>
        )}
        {!local && (
          <>
            <div>
              <dt>{t('model.rates.inputPerMillion')}</dt>
              <dd>{money(rates?.input)}</dd>
            </div>
            <div>
              <dt>{t('model.rates.outputPerMillion')}</dt>
              <dd>{money(rates?.output)}</dd>
            </div>
            {rates?.cacheRead !== undefined && (
              <div>
                <dt>{t('model.rates.cacheReadPerMillion')}</dt>
                <dd>{money(rates.cacheRead)}</dd>
              </div>
            )}
            {rates?.cacheWrite !== undefined && (
              <div>
                <dt>{t('model.rates.cacheWritePerMillion')}</dt>
                <dd>{money(rates.cacheWrite)}</dd>
              </div>
            )}
            {rates?.reasoning !== undefined && (
              <div>
                <dt>{t('model.rates.reasoningPerMillion')}</dt>
                <dd>{money(rates.reasoning)}</dd>
              </div>
            )}
            {!!rates?.request && (
              <div>
                <dt>{t('model.rates.perRequest')}</dt>
                <dd>{money(rates.request)}</dd>
              </div>
            )}
          </>
        )}
      </dl>
      <InputBudget info={info} input={input} output={output} local={local} change={change} />
      <div className="model-caps" role="group" aria-label={t('model.limits.selectInput')}>
        {picks.map((n) => (
          <button key={n} type="button" aria-pressed={n === input} onClick={() => change(n)}>
            {format(n)}
          </button>
        ))}
        {maxInput !== undefined && (
          <button
            type="button"
            disabled={maxInput < 1024}
            aria-pressed={input === maxInput}
            onClick={() => change(maxInput)}
          >
            {t('model.limits.modelMaximum')}
          </button>
        )}
      </div>
      {!valid ? (
        <small className="error" role="alert">
          {t('model.limits.invalidLimits')}
        </small>
      ) : local ? (
        <small>{t('model.limits.localPriority')}</small>
      ) : (
        <small>
          {t('model.limits.fullUsageEstimate')}
          {amount === undefined ? (
            t('usage.unknownCost')
          ) : (
            <b>{t('context.recall.estimatedCount', detail(amount))}</b>
          )}
          {amount !== undefined && t('model.limits.excludedCharges', basis)}
          {rates?.variable && t('model.limits.variableRates')}
        </small>
      )}
      {info.checkedAt && <small>{t('model.limits.asOf', info.checkedAt)}</small>}
    </div>
  )
}
