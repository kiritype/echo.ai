import { usd } from './modelCatalog.ts'

export type CostDisplaySettings = {
  currency: 'KRW' | 'USD'
  exchangeRate: number
  extraPercent: number
}

export const defaultCostDisplay: CostDisplaySettings = {
  currency: 'KRW',
  exchangeRate: 1350,
  extraPercent: 0,
}

function validAmount(value: number, min: number, max: number) {
  return Number.isFinite(value) && value >= min && value <= max && value === Math.round(value * 100) / 100
}

export function costDisplayError(input?: CostDisplaySettings) {
  if (input === undefined) return
  if (input.currency !== 'KRW' && input.currency !== 'USD') return '표시 통화를 확인하세요.'
  if (!validAmount(input.exchangeRate, 0.01, 1_000_000))
    return '환율은 0.01원부터 1,000,000원까지 소수점 두 자리 이내로 입력하세요.'
  if (!validAmount(input.extraPercent, 0, 1000))
    return '추가 비용률은 0%부터 1,000%까지 소수점 두 자리 이내로 입력하세요.'
}

const won = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 0 })

// Prices and receipts stay in USD. Apply the current display rate only to
// the final sum, so many small requests don't lose precision when added up.
export function costDisplay(input?: CostDisplaySettings) {
  const settings = input && !costDisplayError(input) ? input : defaultCostDisplay
  const { currency, exchangeRate, extraPercent } = settings
  const inWon = currency === 'KRW'
  const basis = inWon
    ? '1달러 = ' +
      exchangeRate.toLocaleString('ko-KR') +
      '원 · 추가 비용 ' +
      extraPercent.toLocaleString('ko-KR') +
      '%'
    : 'USD 원금 기준'
  function money(value?: number) {
    if (value === undefined || !Number.isFinite(value) || value < 0) return '미확인'
    if (!inWon) return usd(value)
    if (value === 0) return '0원'
    // Normalize floating-point noise at whole and half won boundaries.
    const amount = Number(((value * exchangeRate * (100 + extraPercent)) / 100).toPrecision(15))
    if (!Number.isFinite(amount)) return '미확인'
    if (amount < 1) return '1원 미만'
    return won.format(amount) + '원'
  }
  function detail(value?: number) {
    const label = money(value)
    return inWon && label !== '미확인' ? label + ' (' + usd(value) + ')' : label
  }
  return { settings, money, detail, basis }
}
