import { useId, useRef, useState } from 'react'
import { RotateCcw, X } from 'lucide-react'
import { activationKeywords, characterNameKey } from '../../../shared/types.ts'

export type KeySettings = { includeName?: boolean; keywords: string[] }
type Props = {
  name: string
  keywords?: string[]
  includeName?: boolean
  always?: boolean
  change: (keys: KeySettings) => void
}

// The name is a live reference. Older characters can also have a literal copy
// of it in keywords. A single chip represents both until the name changes.
export function removeActivationKey(name: string, keys: KeySettings, word: string): KeySettings {
  const key = characterNameKey(word)
  return {
    includeName: keys.includeName !== false && characterNameKey(name) !== key,
    keywords: keys.keywords.filter((item) => characterNameKey(item) !== key),
  }
}

function append(keys: KeySettings, words: string[]): KeySettings {
  return {
    includeName: keys.includeName !== false,
    keywords: activationKeywords({ name: '', includeName: false, keywords: [...keys.keywords, ...words] }),
  }
}

type Draft = { base: KeySettings; original: KeySettings; text: string; editing?: string }

export function ActivationKeys({ name, keywords = [], includeName, always, change }: Props) {
  const id = useId()
  const input = useRef<HTMLInputElement>(null)
  const [draft, setDraft] = useState<Draft>()
  const keys = { includeName, keywords }
  const visible = draft?.base ?? keys
  const chips = activationKeywords({ name, ...visible })
  const automatic = visible.includeName !== false && name.trim()
  const repeated = automatic && visible.keywords.some((k) => characterNameKey(k) === characterNameKey(name))
  const invalid = keywords.some((k) => k.trim().length > 100)
  const value = draft?.text ?? ''

  function edit(word: string) {
    setDraft({ base: removeActivationKey(name, keys, word), original: keys, text: word, editing: word })
    input.current?.focus()
    requestAnimationFrame(() => input.current?.select())
  }
  function type(text: string, commit = false) {
    const words = text.split(/[,，\r\n]/)
    const tail = commit ? '' : words.pop()!
    const base = draft?.base ?? keys
    // Write the unfinished word to the parent too. A keyboard save or a tab
    // change must keep the latest edit even when the field hasn't blurred.
    change(append(base, [...words, tail]))
    if (commit) setDraft(undefined)
    else if (words.length) {
      const completed = append(base, words)
      setDraft({ base: completed, original: completed, text: tail })
    } else setDraft({ base, original: draft?.original ?? keys, editing: draft?.editing, text: tail })
  }

  return (
    <div className="field activation-keys">
      <div className="activation-head">
        <label htmlFor={id}>호출 키워드</label>
        {includeName === false && !draft?.editing && (
          <button
            type="button"
            disabled={!name.trim()}
            onClick={() => {
              setDraft(undefined)
              change({ includeName: true, keywords })
            }}
          >
            <RotateCcw size={13} />
            이름 다시 넣기
          </button>
        )}
      </div>
      {!!chips.length && (
        <div className="activation-chips">
          {chips.map((word, i) => (
            <span key={word} className={automatic && i === 0 ? 'activation-name' : ''}>
              <button
                type="button"
                title={word + ' 수정'}
                aria-label={word + ' 수정'}
                onClick={() => edit(word)}
              >
                <bdi>{word}</bdi>
                {automatic && i === 0 && <small>{repeated ? '이름 + 직접 입력' : '이름'}</small>}
              </button>
              <button
                type="button"
                title={word + ' 삭제'}
                aria-label={word + ' 삭제'}
                onClick={() => {
                  setDraft(undefined)
                  change(removeActivationKey(name, keys, word))
                }}
              >
                <X size={14} />
              </button>
            </span>
          ))}
        </div>
      )}
      <input
        ref={input}
        id={id}
        value={value}
        placeholder="쉼표 또는 Enter로 구분"
        aria-invalid={invalid}
        aria-describedby={id + '-tip'}
        onChange={(e) => type(e.target.value)}
        onBlur={() => setDraft(undefined)}
        onPaste={(e) => {
          const text = e.clipboardData.getData('text')
          if (!/[,，\r\n]/.test(text)) return
          e.preventDefault()
          const el = e.currentTarget
          type(
            value.slice(0, el.selectionStart ?? 0) + text + value.slice(el.selectionEnd ?? value.length),
            true,
          )
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing) return
          if (e.key === 'Enter') {
            e.preventDefault()
            setDraft(undefined)
          } else if (draft && e.key === 'Escape') {
            e.preventDefault()
            e.stopPropagation()
            change(draft.original)
            setDraft(undefined)
          }
        }}
      />
      <small id={id + '-tip'}>
        {draft?.editing
          ? '키워드 수정 중 · Enter로 완료, Esc로 취소'
          : always
            ? '항상 포함 중에는 키워드와 관계없이 설정을 보냅니다.'
            : !chips.length && !value.trim()
              ? includeName !== false && !name.trim()
                ? '이름을 입력하면 첫 키워드로 들어갑니다.'
                : '호출 키워드가 없어 자동으로 불러오지 않습니다.'
              : repeated
                ? '직접 넣은 키워드는 이름을 바꿔도 남습니다. ×를 누르면 겹친 키워드를 함께 지웁니다.'
                : '키워드를 눌러 수정하세요. 이름 표시가 있는 키워드만 이름 변경을 따릅니다.'}
      </small>
      {invalid && <small role="alert">각 키워드를 100자 이내로 줄여 주세요.</small>}
    </div>
  )
}
