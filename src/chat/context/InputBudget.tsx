import { useId } from 'react'
import type { ModelInfo } from '../../../shared/types.ts'
import { limits } from '../../../shared/models/modelCatalog.ts'
import { useCostDisplay } from '../../shared/ui/CostDisplay.tsx'

const number = (n: number) => n.toLocaleString('ko-KR')
export function InputBudget({
  info,
  input,
  output,
  local,
  change,
  disabled = false,
}: {
  info: ModelInfo
  input: number
  output: number
  local: boolean
  change: (tokens: number) => void
  disabled?: boolean
}) {
  const hint = useId()
  const { money } = useCostDisplay()
  const { maxInput } = limits(info, output)
  const known = maxInput !== undefined && maxInput >= 1024
  const allowed = known && !disabled && Number.isSafeInteger(output) && output >= 128
  const ceiling = known ? maxInput : 1024
  const value = Number.isSafeInteger(input) ? Math.max(1024, Math.min(input, ceiling)) : 1024
  const percent = (100 * (value - 1024)) / Math.max(1, ceiling - 1024)
  const price = info.rates?.input
  return (
    <div className="input-budget">
      <label className="sp-slider">
        <span>
          입력 한도<output>{Number.isSafeInteger(input) ? number(input) : '—'} 토큰</output>
        </span>
        <input
          type="range"
          aria-label="입력 한도"
          min={1024}
          max={ceiling}
          step={1}
          value={value}
          disabled={!allowed || ceiling === 1024}
          aria-describedby={hint}
          style={{
            background: `linear-gradient(to right, var(--accent) ${percent}%, var(--line) ${percent}%)`,
          }}
          onChange={(e) => change(e.currentTarget.valueAsNumber)}
        />
      </label>
      <small className="input-bounds">
        <span>1,024</span>
        <span>
          {maxInput === undefined
            ? '모델 최대 미확인'
            : (info.contextWindow ? '출력 예약 후 최대 ' : '최대 ') + number(maxInput)}
        </span>
      </small>
      <small id={hint} className="input-advice">
        {maxInput === undefined && '목록을 조회하거나 모델의 입력 한도를 확인해 직접 입력하세요. '}
        {local
          ? '긴 입력은 메모리 사용량과 응답 대기 시간을 늘릴 수 있습니다. 로드한 크기를 확인하세요.'
          : '실제 전송량이 늘면 요금과 응답 대기 시간이 늘 수 있습니다.'}
        {!local && price !== undefined && Number.isSafeInteger(input) && input >= 1024 && (
          <>
            {' '}
            입력 한도까지 사용 시 약 <b>{money((input * price) / 1e6)}</b> (출력·캐시 할인·도구 요금 제외).
          </>
        )}{' '}
        한도에 가까우면 토큰 추정 오차로 요청이 실패할 수 있습니다.
      </small>
    </div>
  )
}
