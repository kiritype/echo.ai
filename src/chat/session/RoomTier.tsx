import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import {
  flexProvider,
  flexQuote,
  flexTarget,
  flexUnavailable,
  roomTier,
} from '../../../shared/models/serviceTier.ts'
import { FlexRate } from '../../shared/ui/FlexRate.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function RoomTier({ prefs, settings, edit }: Pick<RoomSettingsEditor, 'prefs' | 'settings' | 'edit'>) {
  const choices = (['chat', 'memory'] as const).map((role) => {
    const route = activeModel(settings, role)
    const info = modelInfo(settings, route)
    const preference = prefs.flex?.[role]
    return {
      role,
      label: role === 'chat' ? '대화' : '기억·관계',
      route,
      target: flexTarget(route, info.flex),
      quote: flexQuote(route, info),
      checkedAt: info.flex?.checkedAt,
      selected: roomTier(route, preference, info.flex) === 'flex',
      unavailable: flexUnavailable(route, preference, info.flex),
    }
  })
  if (choices.every(({ route, unavailable }) => !unavailable && (!route.model || runsLocally(route))))
    return null
  const available = choices.filter(({ target }) => target)

  return (
    <>
      <div className="sp-label">처리 등급</div>
      <div
        className="sp-card sp-tier"
        data-option="tier"
        tabIndex={-1}
        role="group"
        aria-label="처리 등급 설정"
      >
        {choices.map(({ role, label, route, target, selected, quote, checkedAt, unavailable }) => {
          function select(useFlex: boolean) {
            if ((!unavailable && selected === useFlex) || (useFlex && !target)) return
            const flex = { ...prefs.flex }
            if (useFlex && target) flex[role] = target
            else delete flex[role]
            edit({ flex })
          }
          return (
            <div className="sp-tier-row" key={role}>
              <div>
                <strong>{label}</strong>
                <small>{route.model || '모델 미설정'}</small>
              </div>
              <div className="sp-options" role="group" aria-label={label + ' 처리 등급'}>
                <button type="button" aria-pressed={!selected && !unavailable} onClick={() => select(false)}>
                  일반
                </button>
                <button type="button" disabled={!target} aria-pressed={selected} onClick={() => select(true)}>
                  Flex
                </button>
              </div>
              {(settings.separate || role === 'memory') &&
                (!quote && !checkedAt && flexProvider(route) ? (
                  <small>Flex 지원 미확인 · 모델 배정에서 목록을 새로고침하세요.</small>
                ) : (
                  <FlexRate quote={quote} checkedAt={checkedAt} />
                ))}
              {unavailable && (
                <small className="error" role="alert">
                  현재 {label} 모델은 Flex를 지원하지 않습니다. 일반을 선택하고 저장하세요.
                </small>
              )}
            </div>
          )
        })}
        {available.length > 0 && (
          <small>
            {available.every(({ route }) => route.provider === 'google')
              ? 'Flex의 목표 처리 시간은 1~15분입니다.'
              : 'Flex는 대기 시간이 길어질 수 있습니다.'}{' '}
            혼잡으로 실패해도 일반 등급으로 자동 재시도하지 않습니다.
          </small>
        )}
        {choices.some(({ role, selected }) => role === 'memory' && selected) && (
          <small role="status">기억 갱신이 끝나야 이 방에서 다음 메시지를 보낼 수 있습니다.</small>
        )}
      </div>
    </>
  )
}
