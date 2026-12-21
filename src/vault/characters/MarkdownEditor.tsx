import { useRef, useState } from 'react'
import { ImagePlus } from 'lucide-react'
import { actorProfile, type ActorCard } from '../../../shared/characters/actors.ts'
import { GalleryPicker } from '../gallery/Gallery.tsx'
import { markdownLimit, type Edit } from './actorDraft.ts'

export function MarkdownEditor({
  card,
  edit,
  refresh,
}: {
  card: ActorCard
  edit: Edit
  refresh: () => void
}) {
  const textarea = useRef<HTMLTextAreaElement>(null)
  const [picking, pick] = useState(false)
  const [error, report] = useState('')
  const length = card.description.length
  const tokens = Math.ceil(new TextEncoder().encode(actorProfile(card)).length / 3)
  function insert(markdown: string) {
    const el = textarea.current
    if (!el) return
    const start = el.selectionStart
    const next = el.value.slice(0, start) + markdown + el.value.slice(el.selectionEnd)
    if (next.length > markdownLimit) {
      report('이미지를 넣으면 70,000자를 초과합니다. 내용을 조금 줄여 주세요.')
      return
    }
    report('')
    edit({ description: next })
    requestAnimationFrame(() => {
      const cursor = start + markdown.length
      el.focus()
      el.setSelectionRange(cursor, cursor)
    })
  }
  return (
    <>
      <div className="av-paper">
        <div className="av-toolbar row">
          <label htmlFor="av-markdown">마크다운</label>
          <span className="spacer" />
          <button type="button" title="그림이나 폴더 양식을 커서 위치에 삽입" onClick={() => pick(true)}>
            <ImagePlus size={16} /> 이미지 삽입
          </button>
        </div>
        <textarea
          id="av-markdown"
          ref={textarea}
          value={card.description}
          rows={11}
          spellCheck={false}
          placeholder={
            '캐릭터 설정을 붙여넣거나 자유롭게 적어 보세요.\n\n## 외모\n짧은 은발에 둥근 안경을 쓴다.\n\n## 성격\n말수가 적지만 낯선 소리에는 귀를 기울인다.\n\n미소 지을 때 ![](/images/이슬/1/미소.png)'
          }
          onChange={(e) => {
            report('')
            edit({ description: e.target.value })
          }}
        />
        <div className="av-meters row">
          <small>{'{{self}} 인물 이름 · {{char}} 작품 제목 · {{user}} 방의 페르소나 이름'}</small>
          <small>
            {length.toLocaleString()}자 · 약 {tokens.toLocaleString()}토큰
          </small>
        </div>
      </div>
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
      {picking && (
        <GalleryPicker
          onPick={insert}
          close={() => {
            pick(false)
            refresh()
          }}
        />
      )}
    </>
  )
}
