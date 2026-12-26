import { t, locale } from '../../i18n/index.ts'
import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import type { ModelOption, Settings } from '../../../shared/types.ts'
import type { Role } from '../../../shared/models/modelRoutes.ts'
import { exampleTokens, tutorialPrices, tutorialQuote } from './tutorial.ts'

const roles = ['chat', 'memory'] as const
const names = () => ({ chat: t('common.chat'), memory: t('common.memoryAndRelationships') })
const match = (value: string) => value.toLowerCase().replace(/[\s./_-]/g, '')

export function TutorialPrices({
  draft,
  options,
  change,
}: {
  draft: Settings
  options: ModelOption[]
  change: (role: Role, id: string) => void
}) {
  const [dollars, currency] = useState(draft.costDisplay?.currency === 'USD')
  const [compare, toggle] = useState(false)
  const [query, search] = useState('')
  const { format, basis } = tutorialPrices(draft.costDisplay, dollars)
  const rows = useMemo(() => options.map((option) => tutorialQuote(draft, option)), [draft, options])
  const selected = (role: Role) => rows.find((row) => row.id === draft[role].model)
  const chat = selected('chat')?.chat
  const memory = selected('memory')?.memory
  const total = chat === undefined || memory === undefined ? undefined : chat + memory
  const filtered = rows.filter((row) => match(row.label + ' ' + row.id).includes(match(query)))
  function card(role: Role) {
    const label = names()[role]
    const row = selected(role)
    const { input, output } = exampleTokens[role]
    return (
      <div key={role} className="tutorial-role" data-role={role}>
        <div className="tutorial-line">
          <b>{t('setup.pricing.roleModel', label)}</b>
          <strong>{format(row?.[role])}</strong>
        </div>
        <small>
          {t('setup.pricing.exampleTokens', input.toLocaleString(locale()), output.toLocaleString(locale()))}
        </small>
        <select
          aria-label={t('setup.pricing.selectModel', label)}
          value={row?.id ?? ''}
          onChange={(event) => change(role, event.target.value)}
        >
          <option value="" disabled>
            {t('common.chooseModel')}
          </option>
          {rows.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <small>{row?.id}</small>
        <div className="tutorial-line tutorial-rate">
          <span>
            {t('usage.inputPricePrefix')}
            <b>{format(row?.rates?.input, true)}</b>
          </span>
          <span>
            {t('setup.pricing.outputPrefix')}
            <b>{format(row?.rates?.output, true)}</b>
          </span>
        </div>
        {row?.rates && (
          <small>
            {row.fetched
              ? t('setup.pricing.fetchedRates')
              : row.checkedAt && t('setup.pricing.ratesAsOf', row.checkedAt)}
            {row.rates.variable && t('usage.conditionalRatesSuffix')}
            {!!row.rates.request && t('setup.pricing.includesRequestFee', format(row.rates.request))}
          </small>
        )}
        {role === 'memory' && row?.structured === false && (
          <small className="ai-caution">{t('model.status.structuredOutputUnconfirmed')}</small>
        )}
      </div>
    )
  }
  const service = draft.chat.provider === 'google'
  return (
    <section className="tutorial-prices stack" aria-label={t('setup.pricing.costPerModel')}>
      <div className="panel tutorial-estimate" aria-live="polite">
        <div className="tutorial-line">
          <b>{t('setup.pricing.combinedExample')}</b>
          <strong>
            {total !== undefined && t('context.cache.approximate')}
            {format(total)}
          </strong>
        </div>
        {total !== undefined && total > 0 && (
          <div className="tutorial-bar" aria-hidden="true">
            <span style={{ width: (chat! / total) * 100 + '%' }} />
          </div>
        )}
        <div className="tutorial-line">
          <span>{t('setup.pricing.roleBreakdown', format(chat), format(memory))}</span>
          <small>{basis}</small>
        </div>
      </div>
      <div className="tutorial-line">
        <div className="ai-presets" role="group" aria-label={t('setup.pricing.units')}>
          <button aria-pressed={!dollars} onClick={() => currency(false)}>
            {t('setup.pricing.krwPerToken')}
          </button>
          <button aria-pressed={dollars} onClick={() => currency(true)}>
            {t('setup.pricing.usdPerMillion')}
          </button>
        </div>
        <button className="tutorial-link" aria-expanded={compare} onClick={() => toggle(!compare)}>
          {compare ? t('setup.pricing.collapseComparison') : t('setup.pricing.compareModels')}
        </button>
      </div>
      <div className="tutorial-pair">{roles.map(card)}</div>
      {compare && (
        <div className="tutorial-compare stack">
          <input
            type="search"
            value={query}
            aria-label={t('model.picker.search')}
            placeholder={t('setup.pricing.searchPlaceholder')}
            onChange={(event) => search(event.target.value)}
          />
          <div className="tutorial-scroll">
            <table aria-label={t('setup.pricing.comparisonTable')}>
              <thead>
                <tr>
                  <th>{t('setup.step.model')}</th>
                  <th>{t('common.input')}</th>
                  <th>{t('setup.pricing.output')}</th>
                  <th>{t('setup.pricing.oneChat')}</th>
                  <th>{t('setup.pricing.oneMemoryUpdate')}</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      {row.label}
                      <small>{row.id}</small>
                    </th>
                    <td>
                      <span>{t('usage.inputPricePrefix')}</span>
                      {format(row.rates?.input, true)}
                    </td>
                    <td>
                      <span>{t('setup.pricing.outputPrefix')}</span>
                      {format(row.rates?.output, true)}
                    </td>
                    {roles.map((role) => (
                      <td key={role}>
                        <button
                          aria-label={t(
                            'setup.pricing.selectForRole',
                            row.label,
                            names()[role],
                            format(row[role]),
                          )}
                          aria-pressed={draft[role].model === row.id}
                          data-role={role}
                          onClick={() => change(role, row.id)}
                        >
                          {draft[role].model === row.id && <Check size={13} />}
                          <span>{names()[role]}</span>
                          {format(row[role])}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && <p className="hint">{t('model.picker.noMatches')}</p>}
          </div>
        </div>
      )}
      <small>
        {service ? (
          <>
            {t('setup.pricing.googlePrefix')}
            <a href="https://aistudio.google.com/docs/changelog#10-08-2026" target="_blank" rel="noreferrer">
              {t('setup.pricing.flashRedirect')}
            </a>
            {t('setup.pricing.redirectSuffix')}
          </>
        ) : (
          t('setup.pricing.openRouterDisclaimer')
        )}
        <a
          href={service ? 'https://aistudio.google.com/docs/pricing' : 'https://openrouter.ai/models'}
          target="_blank"
          rel="noreferrer"
        >
          {t('setup.pricing.standardRates')}
        </a>
        {t('setup.pricing.estimateScope')}
      </small>
    </section>
  )
}
