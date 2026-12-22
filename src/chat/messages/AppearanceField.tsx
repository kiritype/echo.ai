import { useId, useRef, useState } from 'react'
import { Plus, X } from 'lucide-react'
import { appearanceTagLimit } from '../../../labs/illustrations/appearance.ts'
import { appearanceError, appearanceText, splitAppearance } from './appearanceTags.ts'

type Props = {
  value: string
  onChange: (value: string) => void
  disabled: boolean
  mode: 'tags' | 'text'
  setMode: (mode: 'tags' | 'text') => void
}

function TagInput({
  value,
  onChange,
  disabled,
  hint,
  invalid,
}: Pick<Props, 'value' | 'onChange' | 'disabled'> & { hint: string; invalid: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  const [typing, setTyping] = useState<{ value: string; tags: string[]; pending: string }>()
  const { tags, pending } = typing?.value === value ? typing : splitAppearance(value)

  // Keep the last, unfinished tag in the parent's draft too. Undoing the
  // draft, switching people or choosing text mode can then use one value.
  function type(chips: string[], tail: string) {
    const parts = splitAppearance([...chips, tail].join(','), true)
    const next = [...parts.tags, parts.pending].filter(Boolean).join(', ')
    setTyping(parts.pending ? { ...parts, value: next } : undefined)
    onChange(next)
  }
  function commit() {
    setTyping(undefined)
    onChange(appearanceText(value))
    input.current?.focus()
  }
  return (
    <div className="appearance-chip-box">
      {tags.length > 0 && (
        <div className="appearance-chips">
          {tags.map((tag) => (
            <span key={tag} className="appearance-tag">
              <bdi>{tag}</bdi>
              <button
                type="button"
                aria-label={tag + ' 삭제'}
                disabled={disabled}
                onClick={() => {
                  type(
                    tags.filter((item) => item !== tag),
                    pending,
                  )
                  input.current?.focus()
                }}
              >
                <X size={14} aria-hidden />
              </button>
            </span>
          ))}
        </div>
      )}
      <div className="appearance-tag-entry">
        <input
          ref={input}
          className="appearance-tag-input"
          aria-label="새 외형 태그"
          aria-describedby={hint}
          aria-invalid={invalid}
          autoCapitalize="off"
          autoComplete="off"
          spellCheck={false}
          placeholder="태그 입력 후 Enter"
          disabled={disabled}
          value={pending}
          onChange={(e) => type(tags, e.currentTarget.value)}
          onPaste={(e) => {
            // Single-line inputs otherwise concatenate lines from a copied tag list.
            const text = e.clipboardData.getData('text/plain')
            if (!/[\r\n]/.test(text)) return
            e.preventDefault()
            const { selectionStart, selectionEnd } = e.currentTarget
            type(tags, pending.slice(0, selectionStart ?? 0) + text + pending.slice(selectionEnd ?? 0))
          }}
          onKeyDown={(e) => {
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
            e.preventDefault()
            commit()
          }}
        />
        <button
          type="button"
          className="appearance-add"
          onClick={commit}
          disabled={disabled || !pending.trim()}
        >
          <Plus size={15} aria-hidden />
          추가
        </button>
      </div>
    </div>
  )
}

export function AppearanceField({ value, onChange, disabled, mode, setMode }: Props) {
  const hint = useId()
  const [touched, setTouched] = useState(false)
  const text = appearanceText(value)
  const error = value || touched ? appearanceError(value) : ''
  const edit = (next: string) => {
    setTouched(true)
    onChange(next)
  }
  return (
    <div className="appearance-field">
      <div className="appearance-field-head">
        <h3>외형 프롬프트</h3>
        <div className="appearance-modes" role="group" aria-label="프롬프트 편집 방식">
          {(['tags', 'text'] as const).map((key) => (
            <button type="button" key={key} aria-pressed={mode === key} onClick={() => setMode(key)}>
              {key === 'tags' ? '태그' : '텍스트'}
            </button>
          ))}
        </div>
      </div>
      {mode === 'tags' ? (
        <TagInput value={value} onChange={edit} disabled={disabled} hint={hint} invalid={!!error} />
      ) : (
        <textarea
          rows={3}
          aria-label="외형 프롬프트 직접 편집"
          aria-describedby={hint}
          aria-invalid={!!error}
          spellCheck={false}
          value={value}
          placeholder="silver hair, green eyes"
          disabled={disabled}
          onChange={(e) => edit(e.currentTarget.value)}
        />
      )}
      <div className="appearance-field-hint" id={hint}>
        {error ? <span role="alert">{error}</span> : <span>직접 저장한 태그는 AI가 덮어쓰지 않습니다.</span>}
        <span>
          {text.length} / {appearanceTagLimit}
        </span>
      </div>
    </div>
  )
}
