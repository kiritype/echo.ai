import { t } from '../../i18n/index.ts'
import { useRef, useState } from 'react'
import { Check, ImagePlus, Images, Link2Off, Plus, Search } from 'lucide-react'
import type { Bot, Character } from '../../../shared/types.ts'
import { retireExpression } from '../../../shared/characters/actors.ts'
import { imageAccept } from '../api/files.ts'

type Gallery = Bot['images']
type Picture = Gallery[number]
type Props = {
  person: Character
  label?: string
  images: Gallery
  change: (images: Gallery) => void
  upload: (file: File) => Promise<string>
  insert: (markup: string) => void
}

export function uniqueImageKey(filename: string, images: Gallery) {
  const stem =
    filename
      .normalize('NFC')
      .replace(/\.[^.]+$/, '')
      .replace(/[^가-힣\w-]+/g, '_')
      .replace(/^_+|_+$/g, '') || '장면'
  const used = new Set(images.map((image) => image.name.trim()))
  let key = stem.slice(0, 100)
  for (let i = 2; used.has(key); i++) {
    const suffix = '_' + i
    key = stem.slice(0, 100 - suffix.length) + suffix
  }
  return key
}

function Thumbnails({
  pictures,
  selected,
  pick,
}: {
  pictures: Gallery
  selected?: string
  pick: (image: Picture) => void
}) {
  return (
    <div className="ci-thumbnails">
      {pictures.map((image) => (
        <button
          key={image.id}
          type="button"
          title={image.name}
          aria-label={(selected ? t('gallery.editImagePrefix') : t('gallery.linkImagePrefix')) + image.name}
          aria-pressed={selected ? selected === image.id : undefined}
          onClick={() => pick(image)}
        >
          <img loading="lazy" src={image.url} alt="" draggable={false} />
          <span>{image.name || t('common.unnamed')}</span>
          {!selected && <Plus size={16} />}
          {selected === image.id && <Check size={16} />}
        </button>
      ))}
    </div>
  )
}

export function CharacterImages(props: Props) {
  // Switching characters must also clear the search and selection.
  return <GalleryEditor key={props.person.id} {...props} />
}

function GalleryEditor({ person, label, images, change, upload, insert }: Props) {
  const input = useRef<HTMLInputElement>(null)
  const [selected, select] = useState('')
  const [picker, showPicker] = useState(false)
  const [search, setSearch] = useState('')
  const [dragging, setDragging] = useState(false)
  const [uploading, setUploading] = useState(false)
  const linked = images.filter((image) => !image.retired && image.characterId === person.id)
  const current = linked.find((image) => image.id === selected) ?? linked[0]
  const available = images.filter((image) => !image.retired && !image.characterId)
  const term = search.trim().toLowerCase()
  const matches = available.filter((image) =>
    (image.name + ' ' + (image.description ?? '')).toLowerCase().includes(term),
  )
  const key = current?.name.trim() ?? ''
  const issue = !/^[가-힣\w-]{1,100}$/.test(key)
    ? t('gallery.invalidReferenceKey')
    : images.some((image) => image.id !== current?.id && image.name.trim() === key)
      ? t('gallery.duplicateReferenceKey')
      : ''
  const markup = '{{img::' + key + '}}'

  function update(image: Picture, patch: Partial<Picture>) {
    change(images.map((item) => (item.id === image.id ? { ...item, ...patch } : item)))
  }

  function choose(image: Picture) {
    if (!image.characterId) update(image, { characterId: person.id })
    select(image.id)
    showPicker(false)
    setSearch('')
  }

  async function addFiles(files: File[]) {
    if (!files.length || uploading || input.current?.matches(':disabled')) return
    setUploading(true)
    let next = images
    try {
      for (const file of files) {
        let url: string
        try {
          url = await upload(file)
        } catch {
          // The parent displays the upload error. Keep earlier successes.
          break
        }
        const image = {
          id: crypto.randomUUID(),
          name: uniqueImageKey(file.name, next),
          url,
          characterId: person.id,
        }
        next = [...next, image]
        change(next)
        choose(image)
      }
    } finally {
      setUploading(false)
    }
  }

  return (
    <fieldset
      className="character-images"
      aria-label={(label ?? person.name) + t('gallery.imageSuffix')}
      disabled={uploading}
    >
      <div className="ci-header">
        <strong>
          {t('gallery.linkedImage')} <span>{linked.length}</span>
        </strong>
        <button
          type="button"
          className="secondary"
          aria-expanded={picker}
          onClick={() => {
            showPicker(!picker)
            setSearch('')
          }}
        >
          <Images size={15} />
          {picker ? t('gallery.close') : t('gallery.sharedGallery')}
        </button>
      </div>
      {picker && (
        <div className="ci-picker">
          {available.length ? (
            <>
              <label className="ci-search">
                <Search size={15} />
                <input
                  type="search"
                  aria-label={t('gallery.searchShared')}
                  placeholder={t('gallery.searchPlaceholder')}
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              {matches.length ? (
                <>
                  <small>{t('gallery.selectToLink')}</small>
                  <Thumbnails pictures={matches} pick={choose} />
                </>
              ) : (
                <small>{t('common.noSearchResults')}</small>
              )}
            </>
          ) : (
            <small>{t('gallery.noSharedImages')}</small>
          )}
        </div>
      )}
      <input
        ref={input}
        hidden
        type="file"
        multiple
        accept={imageAccept}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? [])
          event.target.value = ''
          void addFiles(files)
        }}
      />
      <button
        type="button"
        className="ci-drop"
        data-dragging={dragging}
        onClick={() => input.current?.click()}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes('Files')) return
          event.preventDefault()
          event.dataTransfer.dropEffect = 'copy'
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          event.preventDefault()
          event.stopPropagation()
          setDragging(false)
          void addFiles(Array.from(event.dataTransfer.files))
        }}
      >
        <ImagePlus size={20} />
        <span>
          {uploading ? t('gallery.addingImage') : dragging ? t('gallery.dropHere') : t('gallery.addImage')}
          <small>{t('gallery.uploadHint')}</small>
        </span>
      </button>
      {!current ? (
        <small>{t('gallery.characterImagesHint')}</small>
      ) : (
        <>
          {linked.length > 1 && <Thumbnails pictures={linked} selected={current.id} pick={choose} />}
          <div className="ci-edit">
            <img className="ci-preview" src={current.url} alt={current.name} />
            <label className="field">
              {t('gallery.referenceKey')}
              <input
                maxLength={100}
                value={current.name}
                readOnly={!!current.expressionId}
                aria-invalid={!!issue}
                onChange={(event) => update(current, { name: event.target.value })}
              />
              {issue ? <small role="alert">{issue}</small> : <code title={markup}>{markup}</code>}
              {current.expressionId && <small>{t('gallery.fixedKeyHint')}</small>}
            </label>
            <label className="field ci-hint">
              {t('gallery.usageInstructions')}
              <textarea
                rows={3}
                maxLength={2000}
                value={current.description ?? ''}
                placeholder={t('gallery.usageExample')}
                onChange={(event) => update(current, { description: event.target.value })}
              />
            </label>
          </div>
          <div className="ci-actions">
            <button
              type="button"
              title={current.expressionId ? t('gallery.priorMessagesOnly') : t('gallery.keepInSharedGallery')}
              onClick={() =>
                current.expressionId
                  ? change(images.map((i) => (i === current ? retireExpression(i) : i)))
                  : update(current, { characterId: undefined })
              }
            >
              <Link2Off size={15} />
              {current.expressionId ? t('gallery.excludeExpression') : t('gallery.unlink')}
            </button>
            <button type="button" className="secondary" disabled={!!issue} onClick={() => insert(markup)}>
              <Plus size={15} />
              {t('gallery.insertIntoOpening')}
            </button>
          </div>
        </>
      )}
    </fieldset>
  )
}
