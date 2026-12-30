import { ChevronDown } from 'lucide-react'
import { useMemo, useState } from 'react'
import { locale, providerName, t } from '../../i18n/index.ts'
import type { Settings } from '../../../shared/types.ts'
import type { LabEvidence } from '../../../shared/models/labEvidence.ts'
import { labModelList } from '../../../shared/models/labModels.ts'

type Props = {
  draft: Settings
  saved?: Settings
  feature: LabEvidence['feature']
  evidence?: LabEvidence[] | 'error'
  retry: () => void
}

function confirmedOn(at: number) {
  return new Date(at).toLocaleDateString(locale())
}

export function SupportedModels({ draft, saved, feature, evidence, retry }: Props) {
  const loaded = Array.isArray(evidence)
  const { asOf, models, confirmed } = useMemo(
    () => labModelList(draft, feature, loaded ? evidence : undefined, saved),
    [draft, feature, evidence, saved, loaded],
  )
  const [query, setQuery] = useState('')
  const searchable = models.length > 6
  const filter = searchable && query.trim().toLowerCase()
  const shown = filter ? models.filter(({ model }) => model.toLowerCase().includes(filter)) : models
  const providers = new Set(shown.map(({ provider }) => provider))
  const id = 'lab-' + feature
  const success = feature === 'flex' ? t('settings.labs.flexConfirmed') : t('settings.labs.cacheConfirmed')
  return (
    <details className="lab-models">
      <summary aria-labelledby={id + '-title ' + id + '-count'}>
        <span id={id + '-count'}>
          {t('settings.labs.modelCount', models.length)}
          <span role="status">
            {loaded
              ? t('settings.labs.confirmedCount', confirmed)
              : evidence === 'error'
                ? t('settings.labs.evidenceError')
                : t('settings.labs.evidenceLoading')}
          </span>
        </span>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <small>{t('settings.labs.catalogAsOf', asOf)}</small>
      {evidence === 'error' && (
        <button type="button" className="secondary" onClick={retry}>
          {t('common.retry')}
        </button>
      )}
      <p className="hint">
        {models.length ? t('settings.labs.evidenceHint') : t('settings.labs.emptyModels')}
      </p>
      {searchable && (
        <input
          type="search"
          aria-label={t('settings.labs.search')}
          placeholder={t('settings.labs.search')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) event.preventDefault()
          }}
        />
      )}
      {filter && !shown.length && (
        <p className="hint" role="status">
          {t('model.picker.noMatches')}
        </p>
      )}
      <div
        className="lab-results"
        tabIndex={shown.length > 6 ? 0 : undefined}
        role="group"
        aria-labelledby={id + '-count'}
      >
        {Array.from(providers, (provider) => (
          <div key={provider} className="lab-provider">
            <h4>
              {provider === 'vertex' ? t('settings.labs.vertexGlobal') : providerName(provider)} (
              {models.filter((row) => row.provider === provider).length})
            </h4>
            <ul>
              {shown
                .filter((row) => row.provider === provider)
                .map(({ model, routes }) => (
                  <li key={model}>
                    <bdi dir="ltr">{model}</bdi>
                    {routes.length ? (
                      <div className="lab-routes">
                        {routes.map(({ id, name, receipt }) => (
                          <div key={id}>
                            <span>{name}</span>
                            <small>{t('settings.labs.connected')}</small>
                            {receipt ? (
                              <>
                                <span className="ai-tag">{success}</span>
                                <span className="lab-dates">
                                  <small>
                                    {t('settings.labs.firstConfirmed', confirmedOn(receipt.firstAt))}
                                  </small>
                                  <small>
                                    {t('settings.labs.lastConfirmed', confirmedOn(receipt.lastAt))}
                                  </small>
                                </span>
                              </>
                            ) : (
                              loaded && <small className="lab-pending">{t('settings.labs.pending')}</small>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      loaded && <small>{t('settings.labs.pending')}</small>
                    )}
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>
    </details>
  )
}
