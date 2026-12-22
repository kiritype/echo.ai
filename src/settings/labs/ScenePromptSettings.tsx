import { useId, useState } from 'react'
import {
  defaultPromptModel,
  type IllustrationConfig,
  type ScenePromptModel,
} from '../../../labs/illustrations/config.ts'
import { sceneConsentScope, sceneTarget } from '../../../labs/illustrations/model.ts'
import { publicModels } from '../../../shared/models/modelCatalog.ts'
import { keyRequired } from '../../../shared/models/modelChoices.ts'
import { providers, type Settings } from '../../../shared/types.ts'
import { InspectButton, type Catalogs } from '../models/ModelConnections.tsx'

type Props = {
  settings: Settings
  value: IllustrationConfig
  registry?: Catalogs
  edit: (patch: Partial<IllustrationConfig>) => void
}

function BudgetField({
  label,
  value,
  min,
  max,
  set,
}: {
  label: string
  value: number
  min: number
  max: number
  set: (n: number) => void
}) {
  const [partial, show] = useState<string>()
  return (
    <label className="field">
      {label}
      <input
        type="number"
        inputMode="numeric"
        min={min}
        max={max}
        required
        value={partial ?? value}
        onChange={(e) => {
          const field = e.currentTarget
          show(field.validity.valid ? undefined : field.value)
          if (field.validity.valid) set(field.valueAsNumber)
        }}
      />
    </label>
  )
}

export function ScenePromptSettings({ settings, value, registry, edit }: Props) {
  const list = useId()
  const prompt = value.promptModel ?? defaultPromptModel
  const minTurns = value.minTurns ?? 1
  const { source, maxInput, maxOutput } = prompt
  const target = sceneTarget(settings)
  const scope = sceneConsentScope(settings)
  const connections = settings.connections ?? []
  const custom = source === 'custom'
  const selected = custom ? connections.find((c) => c.id === prompt.connectionId) : undefined
  const catalog = selected && registry?.catalogs[selected.id]
  const models =
    selected &&
    new Set([
      ...[
        settings.chat,
        settings.memory,
        ...(settings.modelFavorites ?? []),
        ...(settings.recentModels ?? []),
        ...(settings.modelCatalog ?? []),
      ]
        .filter((m) => m && m.connectionId === selected.id && m.model)
        .map((m) => m.model),
      ...(catalog?.options.length ? catalog.options.map((o) => o.id) : publicModels(selected)),
    ])
  const update = (patch: Partial<ScenePromptModel>) => edit({ promptModel: { ...prompt, ...patch } })
  return (
    <>
      <div className="ai-twins">
        <label className="field">
          이미지 프롬프트 작성 모델
          <select
            value={source}
            onChange={(e) => {
              const next = e.currentTarget.value as ScenePromptModel['source']
              const connectionId =
                next === 'custom' && connections.length === 1 ? connections[0].id : undefined
              edit({ promptModel: { source: next, connectionId, maxInput, maxOutput } })
            }}
          >
            <option value="chat">대화 모델과 함께 작성</option>
            <option value="memory">기억·관계 모델 사용</option>
            <option value="custom">별도 모델 지정</option>
          </select>
        </label>
        {value.mode !== 'manual' && (
          <label className="field">
            자동 생성 최소 간격
            <select value={minTurns} onChange={(e) => edit({ minTurns: Number(e.currentTarget.value) })}>
              {Array.from({ length: 20 }, (_, i) => (
                <option key={i} value={i + 1}>
                  {i === 0 ? '1턴 · 제한 없음' : i + 1 + '턴'}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>
      {value.mode !== 'manual' && minTurns > 1 && (
        <small>
          자동 생성 후 {minTurns - 1}턴 동안 그림 요청을 건너뜁니다. 직접 생성은 언제든 가능합니다.
        </small>
      )}
      {source !== 'chat' && (
        <div className="ai-exposure stack scene-prompt">
          {custom && (
            <>
              <div className="ai-line">
                <label className="field">
                  모델 연결
                  <select
                    required
                    value={selected?.id ?? ''}
                    onChange={(e) =>
                      update({
                        connectionId: e.target.value || undefined,
                        model: undefined,
                        consent: undefined,
                      })
                    }
                  >
                    <option value="">연결 선택</option>
                    {connections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </label>
                {selected && registry && <InspectButton item={selected} registry={registry} />}
              </div>
              {selected && (
                <label className="field">
                  이미지 프롬프트 모델 ID
                  <input
                    type="text"
                    list={list}
                    value={prompt.model ?? ''}
                    maxLength={200}
                    placeholder="목록에서 선택하거나 모델 ID 입력"
                    required
                    onChange={(e) => update({ model: e.currentTarget.value, consent: undefined })}
                  />
                  <datalist id={list}>
                    {models && [...models].map((model) => <option key={model} value={model} />)}
                  </datalist>
                </label>
              )}
              {catalog?.problem && <small className="error">{catalog.problem}</small>}
              {!selected && <small>연결 관리에서 등록한 로컬 서버나 외부 서비스를 선택하세요.</small>}
            </>
          )}
          {source === 'memory' && !target && (
            <small className="error">모델 배정에서 기억·관계에 사용할 모델을 먼저 선택하세요.</small>
          )}
          {target && (
            <p>
              {target.connection.name} · {target.model}
              {source === 'memory' && !settings.separate && ' (현재 대화 모델과 공유 중)'}
            </p>
          )}
          <div className="ai-twins">
            <BudgetField
              label="최대 입력 토큰"
              min={250}
              max={2000}
              value={maxInput}
              set={(maxInput) => update({ maxInput })}
            />
            <BudgetField
              label="최대 출력 토큰"
              min={64}
              max={512}
              value={maxOutput}
              set={(maxOutput) => update({ maxOutput })}
            />
          </div>
          <small>
            {value.mode === 'manual' ? '직접 변환을 요청할 때만' : '그림이 필요한 새 답변에서만'} 장면 일부를
            짧은 영어 태그로 바꿉니다. 입력은 지시문을 포함한 추정치로 제한하며, 지원하는 모델은 추론을
            최소화합니다. 기존 태그로 다시 그릴 때는 추가 호출이 없습니다.
          </small>
          <label className="ai-check">
            <input
              type="checkbox"
              checked={!!value.rememberAppearance}
              onChange={(e) => edit({ rememberAppearance: e.target.checked })}
            />
            인물 외형 태그 자동 저장
          </label>
          <small>
            모델이 장면에서 이름과 외형을 추출하면 캐릭터 목록에 없는 인물도 이 방에 저장합니다. 자동 저장을
            꺼도 이미 저장한 외형 태그는 계속 사용할 수 있습니다.
          </small>
          {target && keyRequired(target.connection) && (
            <small className="error">연결 관리에서 인증 정보를 확인하세요.</small>
          )}
          {scope && target && (
            <div className="ai-destination">
              <strong>외부 전송 · {providers[target.connection.provider]}</strong>
              {target.connection.baseUrl && <small>{target.connection.baseUrl}</small>}
              <p>
                외형 묘사가 포함될 수 있는 장면 발췌문과 외형이 저장된 등장인물의 이름을 위 모델로 보냅니다.
                별도 요금이 발생할 수 있습니다.
              </p>
              <label className="ai-check">
                <input
                  type="checkbox"
                  checked={prompt.consent === scope}
                  onChange={(e) => update({ consent: e.target.checked ? scope : undefined })}
                />
                이미지 프롬프트 작성을 위한 외부 전송에 동의합니다.
              </label>
            </div>
          )}
        </div>
      )}
    </>
  )
}
