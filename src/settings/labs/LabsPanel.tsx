import { labDefinitions, labValues, type LabId } from '../../../labs/registry.ts'
import type { Settings } from '../../../shared/types.ts'
import type { Catalogs } from '../models/ModelConnections.tsx'
import { IllustrationSettings } from './IllustrationSettings.tsx'

const groups = [...new Set(labDefinitions.map((lab) => lab.category))].map((category) => ({
  category,
  labs: labDefinitions.filter((lab) => lab.category === category),
}))

type Props = {
  draft: Settings
  edit: (change: Pick<Settings, 'labs' | 'illustration'>) => void
  remote?: boolean
  registry?: Catalogs
}

export function LabsPanel({ draft, edit, remote, registry }: Props) {
  const values = labValues(draft)
  const set = (id: LabId, enabled: boolean) => {
    const prompt = draft.illustration?.promptModel
    const incomplete = prompt?.source === 'custom' && (!prompt.connectionId || !prompt.model?.trim())
    edit({
      labs: { ...values, [id]: enabled },
      ...(id === 'illustrations' &&
        !enabled &&
        draft.illustration &&
        incomplete && { illustration: { ...draft.illustration, promptModel: undefined } }),
    })
  }
  return (
    <>
      {groups.map(({ category, labs }) => (
        <section className="stack labs-group" key={category} aria-label={category}>
          <h2>{category}</h2>
          {labs.map((lab) => {
            const id = 'lab-' + lab.id
            const enabled = values[lab.id]
            const illustrations = lab.id === 'illustrations'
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
                    disabled={illustrations && remote}
                    onChange={(event) => set(lab.id, event.target.checked)}
                  />
                </div>
                <p className="hint" id={id + '-hint'}>
                  {lab.description}
                  {illustrations && remote && ' 이 기능은 Echo를 실행한 PC에서 설정하세요.'}
                </p>
                {illustrations && enabled && !remote && (
                  <IllustrationSettings
                    settings={draft}
                    registry={registry}
                    value={draft.illustration}
                    change={(illustration) => edit({ illustration })}
                  />
                )}
              </div>
            )
          })}
        </section>
      ))}
      <small>설정을 바꿔도 기존 작품과 대화, 기억, 관계 기록은 그대로 유지됩니다.</small>
    </>
  )
}
