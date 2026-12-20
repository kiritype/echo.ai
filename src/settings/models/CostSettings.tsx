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
  const issue = costDisplayError(value)

  return (
    <section className="ai-cost ai-card stack" aria-labelledby="cost-title">
      <div className="ai-line">
        <Coins size={18} />
        <h2 id="cost-title">비용 표시</h2>
        <span className="spacer" />
        <output className="ai-tag" aria-label="1달러 표시 예시">
          {issue ? '입력값 확인' : currency === 'KRW' ? '1달러 ≈ ' + money(1) : '달러 원금 ' + money(1)}
        </output>
      </div>
      <div className="ai-cost-fields">
        <label className="field">
          표시 통화
          <select
            aria-label="표시 통화"
            value={currency}
            onChange={(e) => change({ ...value, currency: e.currentTarget.value === 'USD' ? 'USD' : 'KRW' })}
          >
            <option value="KRW">원화 (KRW)</option>
            <option value="USD">미국 달러 (USD)</option>
          </select>
        </label>
        <label className="field">
          기준 환율 (원/달러)
          <input
            aria-label="기준 환율"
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
          추가 비용률 (%)
          <input
            aria-label="추가 비용률"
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
          {currency === 'KRW'
            ? '달러 금액을 원화로 환산한 뒤 추가 비용률만큼 더합니다.'
            : '달러로 표시할 때는 환율과 추가 비용률을 적용하지 않습니다.'}{' '}
          이전 영수증도 이 기준으로 표시하며 실제 청구액은 바뀌지 않습니다.
        </p>
      )}
    </section>
  )
}
