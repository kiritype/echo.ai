import { t } from '../../i18n/index.ts'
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
        <label htmlFor={id}>{t('library.activationKeywords')}</label>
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
            {t('library.restoreName')}
          </button>
        )}
      </div>
      {!!chips.length && (
        <div className="activation-chips">
          {chips.map((word, i) => (
            <span key={word} className={automatic && i === 0 ? 'activation-name' : ''}>
              <button
                type="button"
                title={word + t('common.editSuffix')}
                aria-label={word + t('common.editSuffix')}
                onClick={() => edit(word)}
              >
                <bdi>{word}</bdi>
                {automatic && i === 0 && (
                  <small>{repeated ? t('library.nameAndCustomKeyword') : t('common.name')}</small>
                )}
              </button>
              <button
                type="button"
                title={word + t('common.deleteSuffix')}
                aria-label={word + t('common.deleteSuffix')}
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
        placeholder={t('library.keywordSeparatorHint')}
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
          ? t('library.editingKeywordHint')
          : always
            ? t('library.alwaysActiveHint')
            : !chips.length && !value.trim()
              ? includeName !== false && !name.trim()
                ? t('library.firstKeywordHint')
                : t('library.noActivationKeywords')
              : repeated
                ? t('library.customKeywordRemovalHint')
                : t('library.keywordEditingHint')}
      </small>
      {invalid && <small role="alert">{t('library.keywordLength')}</small>}
    </div>
  )
}
