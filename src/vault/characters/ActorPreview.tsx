import { useMemo } from 'react'
import { actorProfile, actorWarnings, type ActorCard } from '../../../shared/characters/actors.ts'
import { renderNames, type NameRange } from '../../../shared/chat/names.ts'
import { activationKeywords } from '../../../shared/types.ts'
import type { AssetBinding } from '../../../shared/works/gallery.ts'
import { blank } from '../../shared/works.ts'
import { RichText } from '../../shared/ui/RichText.tsx'
import { expressionLabel } from './actorDraft.ts'

export function ActorPreview({
  card,
  assets,
  label,
}: {
  card: ActorCard
  assets: AssetBinding[]
  label?: string
}) {
  const name = card.name.trim() || '이름 미정'
  const ranges: NameRange[] = []
  const profile = renderNames(actorProfile(card), { self: name }, ranges)
  const tokens = Math.ceil(new TextEncoder().encode(profile).length / 3)
  const warnings = actorWarnings(card)
  const bot = useMemo(() => ({ ...blank(), assets }), [assets])
  return (
    <>
      <div className="row">
        <strong>{card.name.trim() && label ? label : name}</strong>
        <small>
          약 {tokens.toLocaleString()}토큰 · {card.always ? '항상 포함' : `최근 ${card.scanTurns}턴에서 검색`}
        </small>
      </div>
      {!card.always && <small>호출 키워드 · {activationKeywords(card).join(', ') || '없음'}</small>}
      <div className="av-paper av-preview">
        {profile ? (
          <RichText content={profile} nameRanges={ranges} bot={bot} dialogue={false} />
        ) : (
          <small>작성한 설정이 없습니다.</small>
        )}
      </div>
      {warnings.map((warning) => (
        <p className="ai-caution av-warning" key={warning}>
          {warning}
        </p>
      ))}
      {!!card.expressions.length && (
        <>
          <strong>표정과 상황</strong>
          {card.expressions.map((image) => (
            <div className="av-example" key={image.id}>
              <img className="vault-photo" src={image.url} alt="" loading="lazy" />
              <div>
                <b>{expressionLabel(image) || '이름 필요'}</b>
                <small>{image.description}</small>
              </div>
            </div>
          ))}
        </>
      )}
      <small>
        추가할 때 작품과 이름, 키워드, 지침이 겹치는지 확인하세요. 현재 대화에 실제로 들어갈 내용은 채팅방의
        컨텍스트에서 볼 수 있습니다.
      </small>
    </>
  )
}
