import { localizeMessage, t } from '../../i18n/index.ts'
import { Coins } from 'lucide-react'
import {
  costDisplayError,
  defaultCostDisplay,
  type CostDisplaySettings,
} from '../../../shared/models/costDisplay.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'

type Props = {
  value?: CostDisplaySettings
  change: (value: CostDisplaySettings) => void
}

export function CostSettings({ value = defaultCostDisplay, change }: Props) {
  const { money } = useCostDisplay()
  const { currency, exchangeRate, extraPercent } = value
  const issue = localizeMessage(costDisplayError(value))

  return (
    <section className="ai-cost ai-card stack" aria-labelledby="cost-title">
      <div className="ai-line">
        <Coins size={18} />
        <h2 id="cost-title">{t('settings.cost.title')}</h2>
        <span className="spacer" />
        <output className="ai-tag" aria-label={t('settings.cost.dollarExample')}>
          {issue
            ? t('settings.cost.checkInput')
            : currency === 'KRW'
              ? t('settings.cost.convertedAmount', money(1))
              : t('settings.cost.originalAmount', money(1))}
        </output>
      </div>
      <div className="ai-cost-fields">
        <label className="field">
          {t('settings.fields.displayCurrency')}
          <select
            aria-label={t('settings.fields.displayCurrency')}
            value={currency}
            onChange={(e) => change({ ...value, currency: e.currentTarget.value === 'USD' ? 'USD' : 'KRW' })}
          >
            <option value="KRW">{t('settings.cost.krw')}</option>
            <option value="USD">{t('settings.cost.usd')}</option>
          </select>
        </label>
        <label className="field">
          {t('settings.cost.exchangeRateUnit')}
          <input
            aria-label={t('settings.cost.exchangeRate')}
            type="number"
            inputMode="decimal"
            required
            min={0.01}
            max={1_000_000}
            step={0.01}
            value={Number.isFinite(exchangeRate) ? exchangeRate : ''}
            onChange={(e) => change({ ...value, exchangeRate: e.currentTarget.valueAsNumber })}
          />
        </label>
        <label className="field">
          {t('settings.cost.extraPercent')}
          <input
            aria-label={t('settings.fields.extraPercent')}
            type="number"
            inputMode="decimal"
            required
            min={0}
            max={1000}
            step={0.01}
            value={Number.isFinite(extraPercent) ? extraPercent : ''}
            onChange={(e) => change({ ...value, extraPercent: e.currentTarget.valueAsNumber })}
          />
        </label>
      </div>
      {issue ? (
        <p className="error" role="alert">
          {issue}
        </p>
      ) : (
        <p className="hint">
          {currency === 'KRW' ? t('settings.cost.krwConversionHint') : t('settings.cost.usdConversionHint')}
          {t('settings.cost.previousReceiptsHint')}
        </p>
      )}
    </section>
  )
}
