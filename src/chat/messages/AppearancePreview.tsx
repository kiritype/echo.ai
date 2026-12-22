import { useState } from 'react'
import { ScanEye } from 'lucide-react'
import { sceneParts } from '../../../labs/illustrations/prompt.ts'

type Props = {
  name: string
  tags: string
  positive: string
  scene: string
  latest: boolean
  active: boolean
}

export function AppearancePreview({ name, tags, positive, scene, latest, active }: Props) {
  const [include, setInclude] = useState(true)
  const parts = sceneParts(positive, scene, active && include ? [{ name, tags }] : [])
  return (
    <section className="appearance-preview" aria-label="최종 프롬프트 미리보기">
      <div className="row">
        <h3>
          <ScanEye size={16} />
          최종 프롬프트 미리보기
        </h3>
        <label>
          <input
            type="checkbox"
            checked={active && include}
            disabled={!active}
            onChange={(e) => setInclude(e.target.checked)}
          />
          외형 적용
        </label>
      </div>
      <dl>
        <dt>공통 화풍</dt>
        <dd>{parts.style || '설정한 기본 프롬프트 없음'}</dd>
        <dt className="appearance-emphasis">{name || '인물 외형'}</dt>
        <dd className={parts.tags ? 'appearance-emphasis' : ''}>
          {parts.tags ||
            (!active || !include ? '적용 안 함' : tags ? '장면 설명에 포함됨' : '외형 태그 없음')}
        </dd>
        <dt>{latest ? '최근 장면' : '이번 장면'}</dt>
        <dd>{parts.prompt || '장면 설명 없음'}</dd>
      </dl>
      <small>
        여기서는 선택한 인물의 외형만 비교합니다. 그림을 그릴 때는 답변에 이름이 나온 인물의 외형을
        적용합니다.
      </small>
    </section>
  )
}
