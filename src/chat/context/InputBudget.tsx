import { t, locale } from '../../i18n/index.ts'
import { useId } from 'react'
import type { ModelInfo } from '../../../shared/types.ts'
import { limits } from '../../../shared/models/modelCatalog.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'

const number = (n: number) => n.toLocaleString(locale())
export function InputBudget({
  info,
  input,
  output,
  local,
  change,
  disabled = false,
}: {
  info: ModelInfo
  input: number
  output: number
  local: boolean
  change: (tokens: number) => void
  disabled?: boolean
}) {
  const hint = useId()
  const { money } = useCostDisplay()
  const { maxInput } = limits(info, output)
  const known = maxInput !== undefined && maxInput >= 1024
  const allowed = known && !disabled && Number.isSafeInteger(output) && output >= 128
  const ceiling = known ? maxInput : 1024
  const value = Number.isSafeInteger(input) ? Math.max(1024, Math.min(input, ceiling)) : 1024
  const percent = (100 * (value - 1024)) / Math.max(1, ceiling - 1024)
  const price = info.rates?.input
  return (
    <div className="input-budget">
      <label className="sp-slider">
        <span>
          {t('context.budget.inputLimit')}
          <output>
            {Number.isSafeInteger(input) ? number(input) : '—'}
            {t('context.budget.tokenUnit')}
          </output>
        </span>
        <input
          type="range"
          aria-label={t('context.budget.inputLimit')}
          min={1024}
          max={ceiling}
          step={1}
          value={value}
          disabled={!allowed || ceiling === 1024}
          aria-describedby={hint}
          style={{
            background: `linear-gradient(to right, var(--accent) ${percent}%, var(--line) ${percent}%)`,
          }}
          onChange={(e) => change(e.currentTarget.valueAsNumber)}
        />
      </label>
      <small className="input-bounds">
        <span>1,024</span>
        <span>
          {maxInput === undefined
            ? t('context.budget.unknownMax')
            : (info.contextWindow ? t('context.budget.availableInput') : t('context.budget.maximum')) +
              number(maxInput)}
        </span>
      </small>
      <small id={hint} className="input-advice">
        {maxInput === undefined && t('context.budget.manualEntryHint')}
        {local ? t('context.budget.localMemoryWarning') : t('context.budget.costWarning')}
        {!local && price !== undefined && Number.isSafeInteger(input) && input >= 1024 && (
          <>
            {t('context.budget.estimateAtLimit')}
            <b>{money((input * price) / 1e6)}</b>
            {t('context.budget.excludedCosts')}
          </>
        )}
        {t('context.budget.estimationWarning')}
      </small>
    </div>
  )
}
