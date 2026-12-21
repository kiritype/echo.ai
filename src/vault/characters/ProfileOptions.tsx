import type { ActorCard } from '../../../shared/characters/actors.ts'
import { activationKeywords } from '../../../shared/types.ts'
import { ActivationKeys } from '../../shared/ui/ActivationKeys.tsx'
import { SpeakerAliases } from '../../shared/ui/SpeakerFields.tsx'
import type { Edit } from './actorDraft.ts'

const traits = [
  ['appearance', '외형', '표정, 체형, 자주 입는 옷'],
  ['personality', '성격과 가치관', '선택의 기준, 장점과 약점'],
  ['speech', '말투와 습관', '상대에 따른 호칭, 자주 하는 행동'],
  ['examples', '대사 예시', '“지금도 늦지 않았어. 일단 가 보자.”'],
] as const

export function ProfileOptions({ card, edit }: { card: ActorCard; edit: Edit }) {
  return (
    <>
      <details className="av-section">
        <summary>
          추가 프로필 <small>{traits.filter(([key]) => card[key].trim()).length || '선택'}</small>
        </summary>
        <div className="stack">
          <small>작성한 항목은 마크다운 본문 뒤에 붙습니다. 같은 설정을 두 번 적지 않아도 됩니다.</small>
          <div className="fields">
            {traits.map(([key, label, placeholder]) => (
              <label className="field" key={key}>
                {label}
                <textarea
                  rows={2}
                  value={card[key]}
                  maxLength={4000}
                  placeholder={placeholder}
                  onChange={(e) => edit({ [key]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </div>
      </details>
      <SpeakerAliases value={card.speakerAliases} change={(speakerAliases) => edit({ speakerAliases })} />
      <details className="av-section" open>
        <summary>
          활성화 조건{' '}
          <small>
            {card.always
              ? '항상 포함'
              : `호출 키워드 ${activationKeywords(card).length}개 · 최근 ${card.scanTurns}턴`}
          </small>
        </summary>
        <div className="stack">
          <label className="field">
            활성화 조건
            <select
              value={card.always ? 'always' : 'keyword'}
              onChange={(e) => edit({ always: e.target.value === 'always' })}
            >
              <option value="keyword">키워드로 활성화</option>
              <option value="always">항상 포함</option>
            </select>
          </label>
          <ActivationKeys
            name={card.name}
            includeName={card.includeName}
            keywords={card.keywords}
            always={card.always}
            change={edit}
          />
          {!card.always && (
            <div className="row av-trigger">
              <label>
                검색 범위
                <select value={card.scanTurns} onChange={(e) => edit({ scanTurns: Number(e.target.value) })}>
                  {Array.from({ length: 20 }, (_, i) => (
                    <option key={i} value={i + 1}>
                      최근 {i + 1}턴
                    </option>
                  ))}
                </select>
              </label>
              <label>
                <input
                  type="checkbox"
                  checked={card.includeOpening}
                  onChange={(e) => edit({ includeOpening: e.target.checked })}
                />
                첫 장면 포함
              </label>
            </div>
          )}
        </div>
      </details>
    </>
  )
}
