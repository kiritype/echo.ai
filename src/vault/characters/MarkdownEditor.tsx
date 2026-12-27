import { t, locale } from '../../i18n/index.ts'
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
      report(t('character.markdown.imageTooLong'))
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
          <label htmlFor="av-markdown">{t('character.markdown.title')}</label>
          <span className="spacer" />
          <button type="button" title={t('character.markdown.insertHint')} onClick={() => pick(true)}>
            <ImagePlus size={16} />
            {' ' + t('editor.image.insert')}
          </button>
        </div>
        <textarea
          id="av-markdown"
          ref={textarea}
          value={card.description}
          rows={11}
          spellCheck={false}
          placeholder={t('character.markdown.placeholder')}
          onChange={(e) => {
            report('')
            edit({ description: e.target.value })
          }}
        />
        <div className="av-meters row">
          <small>{t('character.markdown.variables')}</small>
          <small>
            {t('character.markdown.size', length.toLocaleString(locale()), tokens.toLocaleString(locale()))}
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
