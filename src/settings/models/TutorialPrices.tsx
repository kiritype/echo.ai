import { useMemo, useState } from 'react'
import { Check } from 'lucide-react'
import type { ModelOption, Settings } from '../../../shared/types.ts'
import type { Role } from '../../../shared/models/modelRoutes.ts'
import { exampleTokens, tutorialPrices, tutorialQuote } from './tutorial.ts'

const roles = ['chat', 'memory'] as const
const names = { chat: '대화', memory: '기억·관계' }
const match = (value: string) => value.toLowerCase().replace(/[\s./_-]/g, '')

export function TutorialPrices({
  draft,
  options,
  change,
}: {
  draft: Settings
  options: ModelOption[]
  change: (role: Role, id: string) => void
}) {
  const [dollars, currency] = useState(draft.costDisplay?.currency === 'USD')
  const [compare, toggle] = useState(false)
  const [query, search] = useState('')
  const { format, basis } = tutorialPrices(draft.costDisplay, dollars)
  const rows = useMemo(() => options.map((option) => tutorialQuote(draft, option)), [draft, options])
  const selected = (role: Role) => rows.find((row) => row.id === draft[role].model)
  const chat = selected('chat')?.chat
  const memory = selected('memory')?.memory
  const total = chat === undefined || memory === undefined ? undefined : chat + memory
  const filtered = rows.filter((row) => match(row.label + ' ' + row.id).includes(match(query)))
  function card(role: Role) {
    const label = names[role]
    const row = selected(role)
    const { input, output } = exampleTokens[role]
    return (
      <div key={role} className="tutorial-role" data-role={role}>
        <div className="tutorial-line">
          <b>{label} 모델</b>
          <strong>{format(row?.[role])}</strong>
        </div>
        <small>
          입력 {input.toLocaleString('ko-KR')} · 출력 {output.toLocaleString('ko-KR')} 토큰
        </small>
        <select
          aria-label={label + ' 모델 선택'}
          value={row?.id ?? ''}
          onChange={(event) => change(role, event.target.value)}
        >
          <option value="" disabled>
            모델 선택
          </option>
          {rows.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label}
            </option>
          ))}
        </select>
        <small>{row?.id}</small>
        <div className="tutorial-line tutorial-rate">
          <span>
            입력 <b>{format(row?.rates?.input, true)}</b>
          </span>
          <span>
            출력 <b>{format(row?.rates?.output, true)}</b>
          </span>
        </div>
        {row?.rates && (
          <small>
            {row.source === '조회' ? '조회 단가' : row.source && '단가 기준 ' + row.source}
            {row.rates.variable && ' · 조건별 요율'}
            {!!row.rates.request && ' · 요청당 ' + format(row.rates.request) + ' 포함'}
          </small>
        )}
        {role === 'memory' && row?.structured === false && (
          <small className="ai-caution">
            구조화 출력 지원이 확인되지 않아 기억 갱신에 실패할 수 있습니다.
          </small>
        )}
      </div>
    )
  }
  const service = draft.chat.provider === 'google'
  return (
    <section className="tutorial-prices stack" aria-label="모델별 비용">
      <div className="panel tutorial-estimate" aria-live="polite">
        <div className="tutorial-line">
          <b>대화 1회 + 기억·관계 갱신 1회</b>
          <strong>
            {total !== undefined && '약 '}
            {format(total)}
          </strong>
        </div>
        {total !== undefined && total > 0 && (
          <div className="tutorial-bar" aria-hidden="true">
            <span style={{ width: (chat! / total) * 100 + '%' }} />
          </div>
        )}
        <div className="tutorial-line">
          <span>
            대화만 {format(chat)} · 기억·관계 {format(memory)}
          </span>
          <small>{basis}</small>
        </div>
      </div>
      <div className="tutorial-line">
        <div className="ai-presets" role="group" aria-label="단가 표시 단위">
          <button aria-pressed={!dollars} onClick={() => currency(false)}>
            1토큰 · 원
          </button>
          <button aria-pressed={dollars} onClick={() => currency(true)}>
            100만 토큰 · $
          </button>
        </div>
        <button className="tutorial-link" aria-expanded={compare} onClick={() => toggle(!compare)}>
          {compare ? '비교 접기' : '모델별 요금 비교'}
        </button>
      </div>
      <div className="tutorial-pair">{roles.map(card)}</div>
      {compare && (
        <div className="tutorial-compare stack">
          <input
            type="search"
            value={query}
            aria-label="모델 검색"
            placeholder="모델 이름이나 ID 검색"
            onChange={(event) => search(event.target.value)}
          />
          <div className="tutorial-scroll">
            <table aria-label="모델별 단가와 역할별 예상 요금">
              <thead>
                <tr>
                  <th>모델</th>
                  <th>입력</th>
                  <th>출력</th>
                  <th>대화 1회</th>
                  <th>기억 1회</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((row) => (
                  <tr key={row.id}>
                    <th scope="row">
                      {row.label}
                      <small>{row.id}</small>
                    </th>
                    <td>
                      <span>입력 </span>
                      {format(row.rates?.input, true)}
                    </td>
                    <td>
                      <span>출력 </span>
                      {format(row.rates?.output, true)}
                    </td>
                    {roles.map((role) => (
                      <td key={role}>
                        <button
                          aria-label={row.label + ' ' + names[role] + ' 모델 선택, ' + format(row[role])}
                          aria-pressed={draft[role].model === row.id}
                          data-role={role}
                          onClick={() => change(role, row.id)}
                        >
                          {draft[role].model === row.id && <Check size={13} />}
                          <span>{names[role]}</span>
                          {format(row[role])}
                        </button>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
            {!filtered.length && <p className="hint">일치하는 모델이 없습니다.</p>}
          </div>
        </div>
      )}
      <small>
        {service ? (
          <>
            Google은{' '}
            <a href="https://aistudio.google.com/docs/changelog#10-08-2026" target="_blank" rel="noreferrer">
              Gemini 3.7 Flash 요청을 3.8 Flash로 자동 연결
            </a>
            합니다.{' '}
          </>
        ) : (
          'OpenRouter는 제공사와 경로에 따라 비용이 달라질 수 있습니다. '
        )}
        <a
          href={service ? 'https://aistudio.google.com/docs/pricing' : 'https://openrouter.ai/models'}
          target="_blank"
          rel="noreferrer"
        >
          일반 요금
        </a>
        에 예시 분량을 적용한 예상액입니다. 출력에 추론을 포함하며 무료 한도, 캐시, Flex, 검색료는 반영하지
        않습니다. 실제 사용 권한과 청구액은 계정에서 확인하세요.
      </small>
    </section>
  )
}
