import { useRef, useState } from 'react'
import { Check, ImagePlus, Trash2 } from 'lucide-react'
import type { ActorCard, Expression } from '../../../shared/characters/actors.ts'
import { imageAccept } from '../../shared/api/files.ts'
import { expressionLabel, type Edit } from './actorDraft.ts'

type Upload = (files: File[], done: (urls: string[]) => void) => Promise<void>

export function Expressions({ card, edit, images }: { card: ActorCard; edit: Edit; images: Upload }) {
  const input = useRef<HTMLInputElement>(null)
  const [dragging, drag] = useState(false)
  const [selected, select] = useState('')
  const { expressions } = card
  const current = expressions.find((e) => e.id === selected) ?? expressions[0]
  function change(patch: Partial<Expression>) {
    edit({ expressions: expressions.map((e) => (e === current ? { ...e, ...patch } : e)) })
  }
  function add(files: File[]) {
    if (!files.length || input.current?.matches(':disabled')) return
    void images(files, (urls) => {
      // File names can contain private text. Only user-authored labels go to the model.
      const added = urls.map((url) => ({
        id: crypto.randomUUID(),
        url,
        emotion: '',
        outfit: '',
        description: '',
      }))
      edit({ expressions: [...expressions, ...added] })
      select(added[0].id)
    })
  }
  return (
    <div className="character-images">
      <input
        ref={input}
        hidden
        multiple
        type="file"
        accept={imageAccept}
        aria-label="표정 이미지 선택"
        onChange={(e) => {
          add(Array.from(e.target.files ?? []))
          e.target.value = ''
        }}
      />
      <button
        type="button"
        className="ci-drop"
        data-dragging={dragging}
        onClick={() => input.current?.click()}
        onDragOver={(e) => {
          if (e.dataTransfer.types.includes('Files')) {
            e.preventDefault()
            drag(true)
          }
        }}
        onDragLeave={() => drag(false)}
        onDrop={(e) => {
          e.preventDefault()
          drag(false)
          add(Array.from(e.dataTransfer.files))
        }}
      >
        <ImagePlus size={20} />
        <span>
          {dragging ? '여기에 놓으세요' : '표정 이미지 추가'}
          <small>여러 장을 선택하거나 끌어 놓으세요. 한 장당 최대 10MB · {expressions.length}/100장</small>
        </span>
      </button>
      {current && (
        <>
          <div className="ci-thumbnails">
            {expressions.map((image, i) => {
              const label = expressionLabel(image) || '이름 필요'
              return (
                <button
                  type="button"
                  key={image.id}
                  aria-label={`표정 ${i + 1} · ${label}`}
                  title={label}
                  aria-pressed={image === current}
                  onClick={() => select(image.id)}
                >
                  <img src={image.url} alt="" loading="lazy" />
                  <span>{label}</span>
                  {image === current && <Check size={16} />}
                </button>
              )
            })}
          </div>
          <div className="ci-edit">
            <img className="ci-preview" src={current.url} alt={expressionLabel(current) || '선택한 표정'} />
            <div className="fields">
              <label className="field">
                표정
                <input
                  value={current.emotion}
                  maxLength={60}
                  placeholder="미소"
                  onChange={(e) => change({ emotion: e.target.value })}
                />
              </label>
              <label className="field">
                의상
                <input
                  value={current.outfit}
                  maxLength={60}
                  placeholder="교복"
                  onChange={(e) => change({ outfit: e.target.value })}
                />
              </label>
            </div>
            <label className="field ci-hint">
              이미지를 사용할 상황
              <textarea
                rows={3}
                value={current.description}
                maxLength={500}
                placeholder="오랜 친구를 만나 반갑게 인사할 때"
                onChange={(e) => change({ description: e.target.value })}
              />
            </label>
          </div>
          <div className="ci-actions">
            <button
              type="button"
              onClick={() => {
                if (confirm('이 표정 이미지를 원본에서 뺄까요? 이미 추가한 작품과 채팅방에는 남습니다.'))
                  edit({ expressions: expressions.filter((e) => e !== current) })
              }}
            >
              <Trash2 size={15} />
              표정 삭제
            </button>
            <button
              type="button"
              className="secondary"
              disabled={card.avatar === current.url}
              onClick={() => edit({ avatar: current.url })}
            >
              {card.avatar === current.url ? '현재 프로필 사진' : '프로필 사진으로'}
            </button>
          </div>
        </>
      )}
      <small>
        이미지마다 표정이나 의상을 적어 주세요. 모델에는 이미지 파일을 전송하지 않고, 작품의 출력 형식에 맞을
        때 참조키와 설명을 전달합니다.
      </small>
    </div>
  )
}
