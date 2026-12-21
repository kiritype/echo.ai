import { Cpu, FilePenLine } from 'lucide-react'
import { limits, modelInfo, roomInput } from '../../../shared/models/modelCatalog.ts'
import { runsLocally } from '../../../shared/models/modelRoutes.ts'
import { roomReasoning } from '../../../shared/models/reasoning.ts'
import { roomTier, tierRates } from '../../../shared/models/serviceTier.ts'
import { providers, type Bot, type Prefs, type Room, type Settings } from '../../../shared/types.ts'
import { ConditionalSettings } from './ConditionalSettings.tsx'
import { InputBudget } from '../context/InputBudget.tsx'
import { RoomReasoning } from './RoomReasoning.tsx'
import { RoomSearchChat } from './RoomSearchChat.tsx'
import { RoomTier } from './RoomTier.tsx'
import { InputCache } from './InputCache.tsx'
import { Disclosure, Slider, TextBox, Toggle } from './SessionControls.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

export function outputLimits(room: Room, prefs: Prefs, settings: Settings) {
  const model = settings.chat.model.trim()
  const base = modelInfo(settings, settings.chat)
  const tier = roomTier(settings.chat, prefs.flex?.chat, base.flex)
  const info = { ...base, rates: tierRates(settings.chat, base.rates, tier, Date.now(), base.flex) }
  const roomCaps = limits(info, prefs.maxTokens)
  const customInput = roomInput(settings, prefs.inputLimit)
  const desired = customInput ?? settings.contextSize
  const effective = Math.min(desired, roomCaps.maxInput ?? Infinity)
  const inputEdited = customInput !== roomInput(settings, room.prefs.inputLimit)
  const invalidInput =
    customInput !== undefined &&
    inputEdited &&
    (!Number.isSafeInteger(customInput) || customInput < 1024 || customInput > effective)
  const roomOutputMax = roomCaps.maxOutput ?? Math.max(32768, prefs.maxTokens)
  // A global model switch can make a previously valid room limit too large.
  // Keep that saved value intact on unrelated edits, just as the prefs API does.
  const invalidOutput =
    (inputEdited || room.prefs.maxTokens !== prefs.maxTokens) &&
    (!Number.isSafeInteger(prefs.maxTokens) || prefs.maxTokens < 128 || prefs.maxTokens > roomOutputMax)
  return {
    model,
    info,
    roomCaps,
    customInput,
    desired,
    effective,
    inputEdited,
    invalidInput,
    roomOutputMax,
    invalidOutput,
  }
}

type Props = RoomSettingsEditor & {
  budget: ReturnType<typeof outputLimits>
  lore?: Bot['lore']
  prompt?: string
}

export function OutputSettings({ room, prefs, settings, edit, link, budget, lore = [], prompt }: Props) {
  const { model, info, roomCaps, customInput, desired, effective, inputEdited, invalidInput, roomOutputMax } =
    budget
  function setInput(tokens: number) {
    edit({ inputLimit: { connectionId: settings.chat.connectionId ?? 'legacy-chat', model, tokens } })
  }
  const reasoningBudget =
    settings.chat.provider === 'openrouter' &&
    typeof settings.chat.routerReasoning === 'number' &&
    !roomReasoning(settings, prefs.reasoning)
      ? settings.chat.routerReasoning
      : undefined
  const fixedTemperature =
    settings.chat.provider === 'anthropic' ||
    (settings.chat.provider === 'openai' && /^(?:o\d|gpt-(?:[5-9]|sol))/i.test(model))
  return (
    <>
      <div className="sp-label">공통 모델 연결</div>
      <div className="sp-card sp-connection">
        {link(
          'settings',
          '전체 설정',
          <Cpu size={19} />,
          providers[settings.chat.provider] + ' · ' + (model || '모델 선택하기'),
        )}
      </div>
      <RoomTier prefs={prefs} settings={settings} edit={edit} />
      <RoomSearchChat prefs={prefs} settings={settings} edit={edit} />
      <div className="sp-label">입력 설정</div>
      <div className="sp-card sp-stack sp-budget">
        <InputBudget
          info={info}
          input={effective}
          output={prefs.maxTokens}
          local={runsLocally(settings.chat)}
          disabled={!model}
          change={setInput}
        />
        <label className="field">
          입력 토큰 직접 입력
          <input
            className="room-output-limit"
            type="number"
            disabled={!model}
            min={1024}
            max={roomCaps.maxInput}
            value={(inputEdited ? desired : effective) || ''}
            onChange={(e) => setInput(Number(e.currentTarget.value))}
          />
        </label>
        {invalidInput ? (
          <small className="error">1,024토큰부터 모델의 입력 한도까지 설정할 수 있습니다.</small>
        ) : (
          desired > effective && (
            <small>출력을 위해 입력을 {effective.toLocaleString('ko-KR')}토큰으로 제한합니다.</small>
          )
        )}
        {!model ? (
          <small>전체 설정에서 대화 모델을 먼저 선택하세요.</small>
        ) : customInput !== undefined ? (
          <>
            <small>이 방에서 현재 연결과 모델을 쓸 때만 적용합니다.</small>
            <button type="button" className="secondary" onClick={() => edit({ inputLimit: undefined })}>
              전체 설정 사용 · {settings.contextSize.toLocaleString('ko-KR')}토큰
            </button>
          </>
        ) : (
          <small>
            전체 설정 사용 중 · 조절하면 이 방의 현재 모델에만 적용합니다.
            {prefs.inputLimit && ' 새로 지정하면 이 방에서 이전 모델에 지정한 값을 대체합니다.'}
          </small>
        )}
        <InputCache prefs={prefs} settings={settings} edit={edit} />
      </div>
      <div className="sp-label">출력 설정</div>
      <div className="sp-card sp-stack sp-budget">
        <Slider
          label="총 출력 한도"
          value={prefs.maxTokens}
          min={128}
          max={roomOutputMax}
          unit="토큰"
          change={(maxTokens) => edit({ maxTokens })}
        />
        <label className="field">
          출력 토큰 직접 입력
          <input
            className="room-output-limit"
            type="number"
            min={128}
            max={roomCaps.maxOutput}
            value={prefs.maxTokens || ''}
            onChange={(e) => edit({ maxTokens: Number(e.currentTarget.value) })}
          />
        </label>
        <small>
          {roomCaps.maxOutput === undefined
            ? '모델 최대 출력 미확인'
            : '설정 가능한 최대 출력 ' + roomCaps.maxOutput.toLocaleString('ko-KR') + '토큰'}
          {info.contextWindow !== undefined &&
            ' · 출력 예약 후 입력 최대 ' + roomCaps.maxInput?.toLocaleString('ko-KR') + '토큰'}
        </small>
        {(prefs.maxTokens < 128 || prefs.maxTokens > roomOutputMax) && (
          <small className="error">총 출력 한도를 확인하세요.</small>
        )}
        {room.lastAnswerTokens && (
          <small>
            최근 답변 본문{' '}
            <b>
              {room.lastAnswerTokens.estimated ? '약 ' : ''}
              {room.lastAnswerTokens.count.toLocaleString('ko-KR')}토큰
            </b>{' '}
            · 추론 제외
          </small>
        )}
        <RoomReasoning prefs={prefs} settings={settings} edit={edit} />
        {reasoningBudget !== undefined && (
          <small className={reasoningBudget >= prefs.maxTokens ? 'error' : undefined}>
            전체 설정의 추론 예산은 {reasoningBudget.toLocaleString('ko-KR')}토큰입니다.{' '}
            {reasoningBudget >= prefs.maxTokens &&
              '대화하려면 총 출력 한도를 이보다 높이거나 모델 배정에서 추론 예산을 낮추세요.'}
          </small>
        )}
        {settings.chat.provider === 'openrouter' && (
          <div className="sp-stack">
            <small>유료 모델은 총 출력이 길어지면 비용이 늘어날 수 있습니다.</small>
            {prefs.maxTokens < 8000 && roomOutputMax >= 8000 && (reasoningBudget ?? 0) < 8000 && (
              <button type="button" className="secondary" onClick={() => edit({ maxTokens: 8000 })}>
                8,000토큰으로 늘리기
              </button>
            )}
          </div>
        )}
        {fixedTemperature ? (
          <small>온도는 모델 기본값을 사용합니다.</small>
        ) : (
          <Slider
            label="온도"
            value={prefs.temperature}
            max={2}
            step={0.01}
            change={(temperature) => edit({ temperature })}
          />
        )}
        <Slider
          label="로어북 예산"
          value={prefs.loreBudget}
          max={32000}
          unit="자"
          change={(loreBudget) => edit({ loreBudget })}
        />
        <ConditionalSettings lore={lore} prompt={prompt} prefs={prefs} edit={edit} />
        <Disclosure title="답변 작성 지침" icon={<FilePenLine size={15} />}>
          <TextBox
            label="답변 작성 지침"
            rows={6}
            placeholder="문체나 대화의 진행 방식을 지정하세요."
            value={prefs.guidance}
            change={(guidance) => edit({ guidance })}
          />
        </Disclosure>
      </div>
      <div className="sp-label">답변 설정</div>
      <div className="sp-card">
        <Toggle
          label="사칭 방지"
          hint="내 대사와 행동을 대신 쓰지 않도록 모델에 요청합니다."
          checked={prefs.noImpersonation}
          change={(noImpersonation) => edit({ noImpersonation })}
        />
      </div>
    </>
  )
}
