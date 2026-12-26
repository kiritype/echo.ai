import { t } from '../../i18n/index.ts'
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
  const source = date ? t('usage.autoLookupPrefix') + date : t('usage.bundledInfo')
  if (!quote)
    return (
      <small className="flex-rate">
        {t('usage.flexUnsupported')}
        {date && ' · ' + source}
      </small>
    )
  const { rates } = quote
  const price =
    rates?.input === undefined && rates?.output === undefined
      ? t('usage.priceUnknown')
      : priceLabel(rates, money, t)
  return compact ? (
    <small className="flex-rate" title={source}>
      Flex {price}
    </small>
  ) : (
    <small className="flex-rate">
      <span>
        {t('usage.flexSupportedPrefix')} {source}
      </span>
      <span>{price}</span>
    </small>
  )
}
