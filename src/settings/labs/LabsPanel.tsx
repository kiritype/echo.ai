import { labDefinitions, labValues, type LabId } from '../../../labs/registry.ts'
import type { Settings } from '../../../shared/types.ts'

const groups = [...new Set(labDefinitions.map((lab) => lab.category))].map((category) => ({
  category,
  labs: labDefinitions.filter((lab) => lab.category === category),
}))

type Props = {
  draft: Settings
  edit: (change: Pick<Settings, 'labs'>) => void
}

export function LabsPanel({ draft, edit }: Props) {
  const values = labValues(draft)
  const set = (id: LabId, enabled: boolean) => edit({ labs: { ...values, [id]: enabled } })
  return (
    <>
      {groups.map(({ category, labs }) => (
        <section className="stack labs-group" key={category} aria-label={category}>
          <h2>{category}</h2>
          {labs.map((lab) => {
            const id = 'lab-' + lab.id
            const enabled = values[lab.id]
            return (
              <div key={lab.id} className="ai-card stack">
                <div className="ai-line">
                  <h3>
                    <label htmlFor={id}>{lab.name}</label>
                  </h3>
                  <span className="spacer" />
                  <span className={enabled ? 'ai-tag' : 'ai-tag neutral'}>
                    {enabled ? '켜짐' : '꺼짐'}
                    {enabled === lab.defaultEnabled && ' · 기본값'}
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
                  {lab.description}
                </p>
              </div>
            )
          })}
        </section>
      ))}
      <small>설정을 바꿔도 기존 작품과 대화, 기억, 관계 기록은 그대로 유지됩니다.</small>
    </>
  )
}
