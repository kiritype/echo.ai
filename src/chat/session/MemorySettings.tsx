import { BookOpen, Network } from 'lucide-react'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import { defaultRecall, memoryInterval, providers } from '../../../shared/types.ts'
import { PinnedTurns, type PinnedTurnActions } from '../messages/PinnedTurns.tsx'
import { intervalLabel, memoryGap, pendingTurns } from '../memory/memorySchedule.ts'
import { Disclosure, Slider, TextBox, Toggle } from './SessionControls.tsx'
import { RecallSettings } from './RecallSettings.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

function MemorySchedule({ room, prefs, settings, edit }: Omit<RoomSettingsEditor, 'link'>) {
  const interval = memoryInterval(prefs, settings)
  const pending = pendingTurns(room)
  const gap = memoryGap(pending, prefs.historyTurns, interval)
  const model = activeModel(settings, 'memory')
  const local = runsLocally(model)
  const changed = prefs.memoryInterval !== room.prefs.memoryInterval
  const until = interval - pending
  const choices = [
    { label: '전체 설정', value: undefined },
    { label: '매 턴', value: 1 },
    { label: '수동', value: 0 },
  ]
  return (
    <div className="sp-card sp-schedule">
      <div className="sp-options" role="group" aria-label="기억·관계 갱신 방식">
        {choices.map(({ label, value }) => (
          <button
            key={label}
            type="button"
            aria-pressed={prefs.memoryInterval === value}
            onClick={() => {
              if (prefs.memoryInterval !== value) edit({ memoryInterval: value })
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <Slider
        label="자동 갱신 주기"
        value={interval}
        max={100}
        display={intervalLabel(interval)}
        change={(memoryInterval) => edit({ memoryInterval })}
      />
      <small>
        {changed && '저장 후 '}
        {prefs.memoryInterval === undefined ? '전체 설정 사용' : '이 방만 적용'}
        {' · '}
        {interval === 0
          ? '직접 요약할 때만 갱신'
          : until <= 1
            ? '다음 답변 저장 후 갱신 예정'
            : until + '턴 뒤 갱신 예정'}
      </small>
      {gap && <small className="sp-gap-note">{gap}</small>}
      <small>
        {providers[model.provider]} · {model.model || '모델 미설정'}
        <br />
        갱신할 때마다 기억 모델에 한 번 더 요청합니다.
        {!local && ' 미반영 대화가 외부로 전송되며 추가 비용이 발생할 수 있습니다.'}
      </small>
    </div>
  )
}

function PromptOverride({
  label,
  shared,
  value,
  change,
}: {
  label: string
  shared: string
  value: string | null
  change: (value: string | null) => void
}) {
  const local = value !== null
  const source = local ? '이 채팅방의 지침으로 대체' : '전체 설정 사용'
  return (
    <div className="sp-prompt">
      <Toggle
        label={label}
        checked={local}
        change={(enabled) => change(enabled ? shared : null)}
        hint={(value ?? shared).trim() ? source : local ? '이 채팅방에서 생략' : '전체 설정이 비어 있어 생략'}
      />
      {local && (
        <TextBox
          label={label}
          value={value}
          max={30000}
          rows={6}
          placeholder="비워 두면 이 지침을 보내지 않습니다."
          change={change}
        />
      )}
    </div>
  )
}

type Props = RoomSettingsEditor & {
  pinnedTurns?: PinnedTurnActions
  locked?: boolean
  dirty: boolean
}

export function MemorySettings({ room, prefs, settings, edit, link, pinnedTurns, locked, dirty }: Props) {
  return (
    <div className="sp-memory">
      <div className="sp-memory-links">
        {link('memory', '기억 관리', <BookOpen size={16} />)}
        {link('relations', '인물 관계도', <Network size={16} />)}
        {pinnedTurns && (
          <PinnedTurns room={room} settings={settings} locked={locked} dirty={dirty} {...pinnedTurns} />
        )}
      </div>
      <RecallSettings room={room} prefs={prefs} settings={settings} edit={edit} />
      <div className="sp-memory-more">
        <Disclosure
          title="입력 한도와 요약 길이"
          value={`${(prefs.recall ?? defaultRecall).budget.toLocaleString('ko-KR')}토큰 · ${prefs.summaryLength}자`}
        >
          <Slider
            label="검색 결과 입력 한도"
            value={(prefs.recall ?? defaultRecall).budget}
            min={256}
            max={16384}
            step={256}
            unit="토큰"
            change={(budget) => edit({ recall: { ...(prefs.recall ?? defaultRecall), budget } })}
          />
          <small>
            검색 한도는 ‘이번 응답만’에도 적용됩니다. 고정한 대화와 최근 원문, 이전 청크 전문은 따로
            계산합니다.
            {prefs.historyTurns > 0 && (prefs.recall ?? defaultRecall).enabled && (
              <>
                {' '}
                이번 입력과 최근 {prefs.historyTurns}턴의 키워드가 고르게 반영되도록 청크를 고릅니다.
                {prefs.searchMode !== 'keyword' && ' 의미 검색을 사용할 수 없으면 키워드로만 찾습니다.'}
              </>
            )}
          </small>
          <Slider
            label="추가로 보낼 장기 사실"
            value={prefs.factLimit}
            max={100}
            unit="개"
            change={(factLimit) => edit({ factLimit })}
          />
          <small>고정한 사실은 개수와 별도로 우선 반영합니다.</small>
          <span>턴별 청크 요약 길이</span>
          <div className="sp-options" role="group" aria-label="턴별 청크 요약 길이">
            {[200, 300, 500, 1000].map((length) => (
              <button
                key={length}
                type="button"
                aria-pressed={prefs.summaryLength === length}
                onClick={() => edit({ summaryLength: length })}
              >
                {length.toLocaleString('ko-KR')}자
              </button>
            ))}
          </div>
        </Disclosure>
        <Disclosure
          title="기억·관계 갱신"
          value={`${intervalLabel(memoryInterval(prefs, settings))} · 미반영 ${pendingTurns(room)}턴`}
        >
          <MemorySchedule room={room} prefs={prefs} settings={settings} edit={edit} />
        </Disclosure>
        <Disclosure
          title="요약·관계 지침"
          value={
            prefs.memoryPromptOverride !== null ||
            prefs.relationPromptOverride !== null ||
            !!prefs.summaryGuide
              ? '이 방에서 설정'
              : '전체 설정'
          }
        >
          <small>
            켠 항목은 현재 기본값을 복사해 편집하고, 저장하면 이 방의 지침만 보냅니다. 비우면 해당 지침을
            생략하고, 끄면 최신 전체 설정을 따릅니다.
          </small>
          <div className="sp-card sp-prompts">
            <PromptOverride
              label="기억 작성·요약 프롬프트"
              shared={settings.memoryPrompt}
              value={prefs.memoryPromptOverride}
              change={(memoryPromptOverride) => edit({ memoryPromptOverride })}
            />
            <PromptOverride
              label="관계 프롬프트"
              shared={settings.relationPrompt}
              value={prefs.relationPromptOverride}
              change={(relationPromptOverride) => edit({ relationPromptOverride })}
            />
          </div>
          <span>추가 요약 지침</span>
          <TextBox
            label="추가 요약 지침"
            placeholder="예) 감정 변화와 중요한 약속을 중심으로 요약해 주세요."
            max={2000}
            rows={4}
            value={prefs.summaryGuide}
            change={(summaryGuide) => edit({ summaryGuide })}
          />
        </Disclosure>
      </div>
    </div>
  )
}
