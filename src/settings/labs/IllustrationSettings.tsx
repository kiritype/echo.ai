import { useEffect, useRef, useState } from 'react'
import { Cable } from 'lucide-react'
import {
  defaultIllustration,
  usesSceneModel,
  type ComfyCatalog,
  type IllustrationConfig,
} from '../../../labs/illustrations/config.ts'
import { errorText, request } from '../../shared/api/api.ts'
import type { Settings } from '../../../shared/types.ts'
import type { Catalogs } from '../models/ModelConnections.tsx'
import { ScenePromptSettings } from './ScenePromptSettings.tsx'

type Props = {
  settings: Settings
  registry?: Catalogs
  value?: IllustrationConfig
  change: (value: IllustrationConfig) => void
}

const modes = {
  manual: ['직접 생성', '답변에서 ‘이 장면 그리기’를 누르고 장면 설명을 입력하면 생성합니다.'],
  ai: ['AI 판단', '대화 모델이 그림이 필요하다고 판단해 장면 태그를 보낸 답변만 그립니다.'],
  always: [
    '매 답변',
    '생성 간격에 맞춰 새 답변에 한 장씩 그립니다. 장면 태그가 없으면 답변의 첫 2,000자를 ComfyUI에 보냅니다.',
  ],
}

const sizes = [
  [1216, 832, '가로'],
  [832, 1216, '세로'],
  [1024, 1024, '정사각형'],
  [512, 512, '빠른 테스트'],
] as const
const dimensions = Array.from({ length: 17 }, (_, i) => 512 + 64 * i)

type Inspection = { port: number; loading?: boolean; catalog?: ComfyCatalog; error?: string }
type NumberKey = 'port' | 'steps' | 'cfg' | 'loraStrength' | 'denoise'

export function IllustrationSettings({ value = defaultIllustration, settings, registry, change }: Props) {
  const { port, width, height, mode } = value
  const separate = usesSceneModel(value)
  const [result, setResult] = useState<Inspection>()
  // A half-typed number is only a form error. It must not block saving another
  // section after this experiment is switched off or a LoRA is cleared.
  const [invalid, setInvalid] = useState<Partial<Record<NumberKey, string>>>({})
  const pending = useRef<AbortController | null>(null)
  useEffect(() => () => pending.current?.abort(), [port])
  const probe = result?.port === port ? result : undefined
  const catalog = probe?.catalog
  const validPort = invalid.port === undefined
  const size = sizes.findIndex(([w, h]) => width === w && height === h)
  const edit = (patch: Partial<IllustrationConfig>) => change({ ...value, ...patch })

  async function inspect() {
    pending.current?.abort()
    const controller = new AbortController()
    pending.current = controller
    setResult({ port, loading: true })
    try {
      const catalog = await request<ComfyCatalog>('illustrations/check', { port }, controller.signal)
      if (!controller.signal.aborted) setResult({ port, catalog })
    } catch (error) {
      if (!controller.signal.aborted) setResult({ port, error: errorText(error) })
    }
  }

  function choice(key: 'checkpoint' | 'lora' | 'sampler' | 'scheduler', label: string, options?: string[]) {
    const current = value[key]
    const absent = current && !options?.includes(current)
    return (
      <label className="field">
        {label}
        <select
          value={current}
          aria-label={label}
          title={current || undefined}
          disabled={!options && !(key === 'lora' && current)}
          onChange={(e) => edit({ [key]: e.currentTarget.value })}
        >
          {key === 'checkpoint' && (
            <option value="">{options ? '체크포인트 선택' : '연결 확인 후 선택'}</option>
          )}
          {key === 'lora' && <option value="">사용 안 함</option>}
          {absent && <option value={current}>{current}</option>}
          {options?.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
        {current.length > 28 && <small className="lab-model-path">{current}</small>}
        {absent && options && <small className="error">이 서버에 없는 항목입니다. 다시 선택하세요.</small>}
      </label>
    )
  }

  function number(key: NumberKey, label: string, min: number, max: number, step = 1) {
    return (
      <label className="field">
        {label}
        <input
          required
          type="number"
          inputMode={step === 1 ? 'numeric' : 'decimal'}
          min={min}
          max={max}
          step={step}
          value={invalid[key] ?? value[key]}
          onChange={(e) => {
            if (key === 'port') {
              pending.current?.abort()
              setResult(undefined)
            }
            const input = e.currentTarget
            const valid = input.validity.valid
            setInvalid({ ...invalid, [key]: valid ? undefined : input.value })
            if (valid) edit({ [key]: input.valueAsNumber })
          }}
        />
      </label>
    )
  }

  return (
    <div className="lab-illustration stack">
      <div className="ai-line lab-illustration-server">
        <div className="field">
          로컬 ComfyUI
          <span>http://127.0.0.1</span>
        </div>
        {number('port', '포트', 1024, 65535)}
        <button type="button" className="secondary" disabled={!validPort || probe?.loading} onClick={inspect}>
          <Cable size={16} />
          {probe?.loading ? '확인 중…' : '연결 확인'}
        </button>
      </div>
      <div aria-live="polite">
        {probe?.error ? (
          <p className="error">{probe.error}</p>
        ) : catalog ? (
          <p className={catalog.checkpoints.length ? 'hint' : 'error'}>
            연결됨 · 체크포인트 {catalog.checkpoints.length}개 · LoRA {catalog.loras.length}개
            {!catalog.checkpoints.length && ' · ComfyUI에 SDXL 체크포인트를 추가하세요.'}
          </p>
        ) : (
          <p className="hint">이 PC에서 ComfyUI를 실행한 뒤 연결을 확인하면 설치된 모델 목록을 불러옵니다.</p>
        )}
      </div>
      {choice('checkpoint', 'SDXL 체크포인트', catalog?.checkpoints)}
      {!value.checkpoint && <small>그림을 생성하려면 체크포인트를 선택하고 설정을 저장하세요.</small>}
      <div className="lab-illustration-size">
        <label className="field">
          해상도
          <select
            value={size}
            onChange={(e) => {
              const [width, height] = sizes[Number(e.currentTarget.value)]
              edit({ width, height })
            }}
          >
            {size < 0 && <option value={-1}>사용자 지정</option>}
            {sizes.map(([w, h, name], i) => (
              <option value={i} key={i}>
                {name} · {w} × {h}
              </option>
            ))}
          </select>
        </label>
        {(['width', 'height'] as const).map((key) => (
          <label className="field" key={key}>
            {key === 'width' ? '너비' : '높이'} (px)
            <select value={value[key]} onChange={(e) => edit({ [key]: Number(e.currentTarget.value) })}>
              {dimensions.map((n) => (
                <option key={n} disabled={n * (key === 'width' ? height : width) > 1_600_000}>
                  {n}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <div className="field">
        생성 방식
        <div className="ai-presets" role="group" aria-label="생성 방식">
          {(['manual', 'ai', 'always'] as const).map((key) => (
            <button type="button" key={key} aria-pressed={mode === key} onClick={() => edit({ mode: key })}>
              {modes[key][0]}
            </button>
          ))}
        </div>
        <small aria-live="polite">
          {separate && mode !== 'manual'
            ? mode === 'ai'
              ? '대화 모델이 장면을 표시한 답변만 선택한 모델로 변환합니다.'
              : '생성 간격에 맞춰 새 답변의 일부를 선택한 모델로 변환합니다.'
            : modes[mode][1]}
          {!separate &&
            mode !== 'manual' &&
            ' 대화 요청에 영어 장면 태그 지시를 추가합니다. 별도 모델 호출은 없지만 대화 토큰 사용량이 늘 수 있습니다.'}
        </small>
      </div>
      <ScenePromptSettings settings={settings} registry={registry} value={value} edit={edit} />
      <div className="ai-twins">
        <label className="field">
          기본 프롬프트
          <textarea
            rows={3}
            maxLength={2000}
            placeholder="watercolor, soft lighting"
            value={value.positive}
            onChange={(e) => edit({ positive: e.currentTarget.value })}
          />
        </label>
        <label className="field">
          네거티브 프롬프트
          <textarea
            rows={3}
            maxLength={2000}
            placeholder="text, watermark, blurry"
            value={value.negative}
            onChange={(e) => edit({ negative: e.currentTarget.value })}
          />
        </label>
      </div>
      <details className="ai-tuning">
        <summary>LoRA · 샘플링 · 참조 그림 설정</summary>
        <div className="lab-illustration-advanced">
          {choice('lora', 'LoRA', catalog?.loras)}
          {value.lora && number('loraStrength', 'LoRA 강도', 0, 2, 0.01)}
          {choice('sampler', '샘플러', catalog?.samplers)}
          {choice('scheduler', '스케줄러', catalog?.schedulers)}
          {number('steps', '생성 단계 (Steps)', 1, 50)}
          {number('cfg', '프롬프트 강도 (CFG)', 1, 15, 0.01)}
          {number('denoise', '참조 그림 변경 강도', 0.1, 1, 0.01)}
        </div>
        <small>참조 그림을 사용할 때 변경 강도가 낮을수록 원본에 가까워집니다.</small>
      </details>
      <p className="hint">ComfyUI의 임시 파일과 작업 이력에 장면 설명과 그림이 남을 수 있습니다.</p>
    </div>
  )
}
