import { t } from '../../i18n/index.ts'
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
        aria-label={t('character.expression.select')}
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
          {dragging ? t('gallery.dropHere') : t('character.expression.add')}
          <small>{t('character.expression.dropHint', expressions.length)}</small>
        </span>
      </button>
      {current && (
        <>
          <div className="ci-thumbnails">
            {expressions.map((image, i) => {
              const label = expressionLabel(image) || t('vault.actorPreview.missingName')
              return (
                <button
                  type="button"
                  key={image.id}
                  aria-label={t('character.expression.numbered', i + 1, label)}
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
            <img
              className="ci-preview"
              src={current.url}
              alt={expressionLabel(current) || t('character.expression.selected')}
            />
            <div className="fields">
              <label className="field">
                {t('character.expression.expression')}
                <input
                  value={current.emotion}
                  maxLength={60}
                  placeholder={t('character.expression.expressionExample')}
                  onChange={(e) => change({ emotion: e.target.value })}
                />
              </label>
              <label className="field">
                {t('character.expression.outfit')}
                <input
                  value={current.outfit}
                  maxLength={60}
                  placeholder={t('character.expression.outfitExample')}
                  onChange={(e) => change({ outfit: e.target.value })}
                />
              </label>
            </div>
            <label className="field ci-hint">
              {t('character.expression.usage')}
              <textarea
                rows={3}
                value={current.description}
                maxLength={500}
                placeholder={t('character.expression.usageExample')}
                onChange={(e) => change({ description: e.target.value })}
              />
            </label>
          </div>
          <div className="ci-actions">
            <button
              type="button"
              onClick={() => {
                if (confirm(t('character.expression.confirmRemove')))
                  edit({ expressions: expressions.filter((e) => e !== current) })
              }}
            >
              <Trash2 size={15} />
              {t('character.expression.delete')}
            </button>
            <button
              type="button"
              className="secondary"
              disabled={card.avatar === current.url}
              onClick={() => edit({ avatar: current.url })}
            >
              {card.avatar === current.url
                ? t('character.expression.currentAvatar')
                : t('character.expression.useAsAvatar')}
            </button>
          </div>
        </>
      )}
      <small>{t('character.expression.modelHint')}</small>
    </div>
  )
}
