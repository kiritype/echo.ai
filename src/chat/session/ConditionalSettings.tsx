import type { Bot } from '../../../shared/types.ts'
import { promptVariables, type ConditionalLore } from '../../../shared/works/conditionalLore.ts'
import { Disclosure, Toggle } from './SessionControls.tsx'
import type { SessionEditor } from './sessionTypes.ts'

type Props = SessionEditor & { lore: Bot['lore']; prompt?: string }
type Variable = ConditionalLore['variables'][number]

// A named variable shared by several logical entries gets one room control.
export function ConditionalSettings({ lore, prompt = '', prefs, edit }: Props) {
  const variables = new Map<string, Variable>(promptVariables(prompt).map((v) => [v.name, v]))
  for (const entry of lore) {
    if (!entry.enabled || !entry.conditional) continue
    for (const variable of entry.conditional.variables) variables.set(variable.name, variable)
  }
  if (!variables.size) return null
  const values = prefs.loreVariables ?? {}
  const entries = [...variables.values()]
  const toggles = entries.filter((v) => v.kind === 'toggle' && !v.field)
  function update(name: string, value: string) {
    const next = { ...values }
    if (value) next[name] = value
    else delete next[name]
    edit({ loreVariables: Object.keys(next).length ? next : undefined })
  }
  function selectAll(value: string) {
    edit({ loreVariables: { ...values, ...Object.fromEntries(toggles.map((item) => [item.name, value])) } })
  }
  return (
    <Disclosure title="조건부 로어" value={variables.size + '개 변수'}>
      <small>
        이 방에만 적용합니다. 직접 정한 값이 상태창과 작품 기본값보다 우선합니다. 저장 후 입력 컨텍스트
        미리보기에서 평가한 글자 수와 제외 사유를 확인하세요.
      </small>
      {toggles.length > 1 && (
        <div className="row">
          <button type="button" className="secondary" onClick={() => selectAll('1')}>
            전체 선택
          </button>
          <button type="button" className="secondary" onClick={() => selectAll('0')}>
            전체 해제
          </button>
        </div>
      )}
      {entries.map((v) => {
        const { kind, name, field } = v
        const label = v.label || name
        const override = values[name]
        const change = (value: string) => update(name, value)
        if (kind === 'toggle' && !field)
          return (
            <Toggle
              key={name}
              label={label}
              checked={(override ?? v.value) === '1'}
              change={(on) => change(on ? '1' : '0')}
            />
          )
        const choices = kind === 'toggle' ? ['1', '0'] : v.choices
        const automatic = field
          ? '상태창 · ' + field
          : kind === 'schoolYear'
            ? '기준 날짜에서 자동 계산 · ' + (v.startMonth ?? 4) + '월 시작'
            : '작품 기본값'
        const fallback = automatic + (v.value ? ' · ' + v.value : '')
        const current = override ?? ''
        return (
          <label key={name} className="field">
            {label}
            {choices ? (
              <select value={current} onChange={(e) => change(e.currentTarget.value)}>
                <option value="">{fallback}</option>
                {choices.map((choice) => (
                  <option key={choice} value={choice}>
                    {kind === 'toggle' ? (choice === '1' ? '사용' : '해제') : choice}
                  </option>
                ))}
              </select>
            ) : (
              <>
                <input
                  type={kind === 'date' ? 'date' : 'text'}
                  inputMode={kind === 'schoolYear' ? 'numeric' : undefined}
                  maxLength={kind === 'schoolYear' ? 4 : 128}
                  value={kind === 'date' ? current.replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') : current}
                  onChange={(e) => change(e.currentTarget.value)}
                />
                <small>비우면 {fallback}</small>
              </>
            )}
          </label>
        )
      })}
      <button
        type="button"
        className="secondary"
        disabled={!prefs.loreVariables}
        onClick={() => edit({ loreVariables: undefined })}
      >
        이 방의 조건 변수 초기화
      </button>
    </Disclosure>
  )
}
