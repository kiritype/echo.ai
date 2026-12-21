import { useState } from 'react'
import {
  invalidAliases,
  isSpeakerFormat,
  speakerAliasesHint,
  speakerFormatHint,
  speakerFormats,
} from '../../../shared/chat/speakers.ts'

export function SpeakerAliases({ value, change }: { value?: string[]; change: (aliases: string[]) => void }) {
  const invalid = invalidAliases(value)
  return (
    <label className="field">
      대사 인식용 별칭
      <textarea
        rows={2}
        placeholder={'엘리\nElizabeth'}
        value={value?.join('\n') ?? ''}
        aria-invalid={invalid}
        onChange={(e) => change(e.target.value.split('\n'))}
      />
      {invalid ? (
        <small className="error">{speakerAliasesHint}</small>
      ) : (
        <small>
          한 줄에 하나씩 입력하세요. 사진을 표시할 때만 사용하며 호출 키워드에는 추가되지 않습니다.
        </small>
      )}
    </label>
  )
}

export function SpeakerFormat({
  value,
  change,
  room,
  workFormat,
}: {
  value?: string
  change: (format?: string) => void
  room?: boolean
  workFormat?: string
}) {
  const [typing, customize] = useState(false)
  const inherit = room && value === undefined
  const custom = !inherit && (typing || (value && !speakerFormats.some((f) => f === value)))
  const selection = inherit ? 'inherit' : custom ? 'custom' : (value ?? '')
  const format = inherit ? workFormat : value
  const invalid = !!format && !isSpeakerFormat(format)
  return (
    <div className="field">
      <label className="field">
        인물별 말풍선
        <select
          value={selection}
          onChange={(e) => {
            const selected = e.target.value
            customize(selected === 'custom')
            change(selected === 'inherit' ? undefined : selected === 'custom' ? '【NPC】' : selected)
          }}
        >
          {room && <option value="inherit">작품 설정 따르기</option>}
          <option value="">끄기</option>
          {speakerFormats.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
          <option value="custom">직접 입력</option>
        </select>
      </label>
      {custom && (
        <input
          aria-label="대사 인식 형식"
          aria-invalid={invalid}
          value={value ?? ''}
          maxLength={64}
          placeholder="예) NPC: "
          onChange={(e) => change(e.target.value)}
        />
      )}
      {invalid ? (
        <small className="error">{speakerFormatHint}</small>
      ) : (
        <small>
          {inherit && '작품 설정 · '}
          {format ? format.replace('NPC', '엘리') + ' “안녕.”' : '꺼짐'}
          <br />줄 맨 앞의 NPC 자리에 인물 이름이나 별칭이 있으면 그 줄만 묶습니다. AI 출력 지시에는 영향을
          주지 않습니다.
        </small>
      )}
    </div>
  )
}
