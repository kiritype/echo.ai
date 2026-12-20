import type { Bot, Character } from '../../../shared/types.ts'
import { ActivationKeys } from '../../shared/ui/ActivationKeys.tsx'

type Props = {
  person: Character
  linkedLore: Bot['lore']
  update: (patch: Partial<Character>) => void
}

export function CharacterActivation({ person, linkedLore, update }: Props) {
  const invalidKeyword = person.keywords?.some((k) => k.trim().length > 100)
  const keywordField = (
    <ActivationKeys
      key={person.id}
      name={person.name}
      keywords={person.keywords}
      includeName={person.includeName}
      always={person.always !== false}
      change={update}
    />
  )

  return (
    <div className="cast-activation field">
      <div className="row editor-between">
        <b>프롬프트에 포함할 조건</b>
        <label className="row">
          <input
            type="checkbox"
            checked={person.enabled !== false}
            onChange={(e) => update({ enabled: e.target.checked })}
          />
          사용
        </label>
      </div>
      {invalidKeyword &&
        (person.enabled === false || person.always !== false || !!linkedLore.length) &&
        keywordField}
      {linkedLore.length ? (
        <p className="hint">
          {person.enabled === false
            ? '사용을 끄면 연결된 로어도 비활성화됩니다.'
            : '로어북의 활성화 조건을 따릅니다.'}{' '}
          {linkedLore
            .map((item) => (item.title || '이름 없음') + (item.enabled ? '' : ' (꺼짐)'))
            .join(' · ')}
        </p>
      ) : person.enabled === false ? (
        <p className="hint">
          인물 설정과 연결된 이미지 지침을 보내지 않습니다. 기존 대화와 기억은 유지됩니다.
        </p>
      ) : (
        <>
          <div className="cast-modes">
            <button
              type="button"
              aria-pressed={person.always !== false}
              onClick={() => update({ always: true })}
            >
              항상 포함
            </button>
            <button
              type="button"
              aria-pressed={person.always === false}
              onClick={() => update({ always: false })}
            >
              키워드로 활성화
            </button>
          </div>
          {person.always === false ? (
            <div className="stack cast-rules">
              {keywordField}
              <label className="field">
                최근 대화 탐색 범위 · {person.scanTurns ?? 3}턴
                <input
                  type="range"
                  min={1}
                  max={20}
                  value={person.scanTurns ?? 3}
                  onChange={(e) => update({ scanTurns: +e.target.value })}
                />
              </label>
              <label className="row">
                <input
                  type="checkbox"
                  checked={person.includeOpening !== false}
                  onChange={(e) => update({ includeOpening: e.target.checked })}
                />
                탐색 범위 안의 첫 메시지도 검색
              </label>
              <small>
                현재 입력을 1턴으로 셉니다. 범위 안에 키워드가 하나라도 나오면 설정과 이미지 지침을
                포함합니다.
              </small>
            </div>
          ) : (
            <small>매번 대화 모델에 이 인물의 설정을 보냅니다.</small>
          )}
        </>
      )}
    </div>
  )
}
