import { useEffect, useState } from 'react'
import { t } from '../../i18n/index.ts'
import { request } from '../../shared/api/api.ts'
import type { LabEvidence } from '../../../shared/models/labEvidence.ts'
import { labDefinitions, labValues, type LabId } from '../../../labs/registry.ts'
import type { Settings } from '../../../shared/types.ts'
import { SupportedModels } from './SupportedModels.tsx'

const groups = [...new Set(labDefinitions.map((lab) => lab.category))].map((category) => ({
  category,
  labs: labDefinitions.filter((lab) => lab.category === category),
}))

type Props = {
  draft: Settings
  saved?: Settings
  edit: (change: Pick<Settings, 'labs'>) => void
}

export function LabsPanel({ draft, saved, edit }: Props) {
  const [evidence, setEvidence] = useState<LabEvidence[] | 'error'>()
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    setEvidence(undefined)
    request<LabEvidence[]>('labs/evidence', undefined, abort.signal)
      .then((rows) => {
        if (!abort.signal.aborted) setEvidence(Array.isArray(rows) ? rows : 'error')
      })
      .catch(() => {
        if (!abort.signal.aborted) setEvidence('error')
      })
    return () => abort.abort()
  }, [attempt])

  const values = labValues(draft)
  const set = (id: LabId, enabled: boolean) => edit({ labs: { ...values, [id]: enabled } })
  return (
    <>
      {groups.map(({ category, labs }) => (
        <section className="stack labs-group" key={category} aria-label={t(category)}>
          <h2>{t(category)}</h2>
          {labs.map((lab) => {
            const id = 'lab-' + lab.id
            const enabled = values[lab.id]
            return (
              <div key={lab.id} className="ai-card stack">
                <div className="ai-line">
                  <h3 id={id + '-title'}>
                    <label htmlFor={id}>{t(lab.name)}</label>
                  </h3>
                  <span className="spacer" />
                  <span className={enabled ? 'ai-tag' : 'ai-tag neutral'}>
                    {enabled ? t('context.search.enabled') : t('common.off')}
                    {enabled === lab.defaultEnabled && t('settings.labs.defaultSuffix')}
                  </span>
                  <input
                    type="checkbox"
                    id={id}
                    role="switch"
                    aria-describedby={id + '-hint'}
                    checked={enabled}
                    onChange={(event) => set(lab.id, event.target.checked)}
                  />
                </div>
                <p className="hint" id={id + '-hint'}>
                  {t(lab.description)}
                </p>
                {(lab.id === 'cacheOptimization' || lab.id === 'flex') && (
                  <SupportedModels
                    draft={draft}
                    saved={saved}
                    feature={lab.id}
                    evidence={evidence}
                    retry={() => setAttempt((n) => n + 1)}
                  />
                )}
              </div>
            )
          })}
        </section>
      ))}
      <small>{t('settings.labs.dataRetentionHint')}</small>
    </>
  )
}
