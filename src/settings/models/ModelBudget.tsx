import type { ModelInfo } from '../../../shared/types.ts'
import { costUsd, limits } from '../../../shared/models/modelCatalog.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'
import { InputBudget } from '../../chat/context/InputBudget.tsx'

const format = (n?: number) => n?.toLocaleString('ko-KR') ?? '미확인'
export function ModelBudget({
  info,
  input,
  output,
  local,
  change,
}: {
  info: ModelInfo
  input: number
  output: number
  local: boolean
  change: (value: number) => void
}) {
  const { maxInput, maxOutput } = limits(info, output)
  const { money, detail, basis } = useCostDisplay()
  const { rates } = info
  const valid =
    Number.isSafeInteger(input) &&
    input >= 1024 &&
    Number.isSafeInteger(output) &&
    output >= 128 &&
    input <= (maxInput ?? Infinity) &&
    output <= (maxOutput ?? Infinity)
  const amount = valid ? costUsd(rates, { input, output }) : undefined
  const picks = [16384, 32768, 65536, 131072].filter((n) => n < (maxInput ?? 0))
  return (
    <div className="model-budget">
      <dl>
        {info.contextWindow !== undefined && (
          <div>
            <dt>전체 컨텍스트</dt>
            <dd>{format(info.contextWindow)}</dd>
          </div>
        )}
        <div>
          <dt>{info.contextWindow ? '출력 예약 후 입력 최대' : '최대 입력'}</dt>
          <dd>{format(maxInput)}</dd>
        </div>
        <div>
          <dt>모델 최대 출력</dt>
          <dd>{format(info.maxOutput)}</dd>
        </div>
        {maxOutput !== undefined && maxOutput !== info.maxOutput && (
          <div>
            <dt>설정 가능한 출력</dt>
            <dd>{format(maxOutput)}</dd>
          </div>
        )}
        {!local && (
          <>
            <div>
              <dt>입력 / 100만 토큰</dt>
              <dd>{money(rates?.input)}</dd>
            </div>
            <div>
              <dt>출력 / 100만 토큰</dt>
              <dd>{money(rates?.output)}</dd>
            </div>
            {rates?.cacheRead !== undefined && (
              <div>
                <dt>캐시 읽기 / 100만</dt>
                <dd>{money(rates.cacheRead)}</dd>
              </div>
            )}
            {rates?.cacheWrite !== undefined && (
              <div>
                <dt>캐시 쓰기 / 100만</dt>
                <dd>{money(rates.cacheWrite)}</dd>
              </div>
            )}
            {rates?.reasoning !== undefined && (
              <div>
                <dt>추론 / 100만</dt>
                <dd>{money(rates.reasoning)}</dd>
              </div>
            )}
            {!!rates?.request && (
              <div>
                <dt>요청당</dt>
                <dd>{money(rates.request)}</dd>
              </div>
            )}
          </>
        )}
      </dl>
      <InputBudget info={info} input={input} output={output} local={local} change={change} />
      <div className="model-caps" role="group" aria-label="입력 한도 선택">
        {picks.map((n) => (
          <button key={n} type="button" aria-pressed={n === input} onClick={() => change(n)}>
            {format(n)}
          </button>
        ))}
        {maxInput !== undefined && (
          <button
            type="button"
            disabled={maxInput < 1024}
            aria-pressed={input === maxInput}
            onClick={() => change(maxInput)}
          >
            모델 최대
          </button>
        )}
      </div>
      {!valid ? (
        <small className="error" role="alert">
          입력과 총 출력 한도를 확인하세요.
        </small>
      ) : local ? (
        <small>로컬 실행 · 이 PC에서 로드한 설정을 우선합니다.</small>
      ) : (
        <small>
          입력과 출력을 모두 쓸 때 {amount === undefined ? '비용 미확인' : <b>약 {detail(amount)}</b>}
          {amount !== undefined && ' · ' + basis + ' · 캐시 할인과 도구 요금 제외'}
          {rates?.variable && ' · 조건별 요율에 따라 달라짐'}
        </small>
      )}
      {info.checkedAt && <small>모델 정보 기준일 {info.checkedAt}</small>}
    </div>
  )
}
