import { priceLabel } from '../../../shared/models/modelCatalog.ts'
import type { flexQuote } from '../../../shared/models/serviceTier.ts'
import { useCostDisplay } from './CostDisplay.tsx'

type Props = {
  quote: ReturnType<typeof flexQuote>
  checkedAt?: string
  compact?: boolean
}

export function FlexRate({ quote, checkedAt, compact }: Props) {
  const { money } = useCostDisplay()
  const date = quote ? quote.checkedAt : checkedAt
  const source = date ? '자동 조회 ' + date : '내장 정보'
  if (!quote) return <small className="flex-rate">Flex 미지원{date && ' · ' + source}</small>
  const { rates } = quote
  const price =
    rates?.input === undefined && rates?.output === undefined ? '단가 미확인' : priceLabel(rates, money)
  return compact ? (
    <small className="flex-rate" title={source}>
      Flex {price}
    </small>
  ) : (
    <small className="flex-rate">
      <span>Flex 지원 · {source}</span>
      <span>{price}</span>
    </small>
  )
}
