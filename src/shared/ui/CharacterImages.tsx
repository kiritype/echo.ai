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
          aria-label={(selected ? '이미지 편집 ' : '이미지 연결 ') + image.name}
          aria-pressed={selected ? selected === image.id : undefined}
          onClick={() => pick(image)}
        >
          <img loading="lazy" src={image.url} alt="" draggable={false} />
          <span>{image.name || '이름 없음'}</span>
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
    ? '한글, 영문, 숫자, 밑줄, 하이픈을 사용해 주세요.'
    : images.some((image) => image.id !== current?.id && image.name.trim() === key)
      ? '이미 사용 중인 참조키입니다.'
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
      aria-label={(label ?? person.name) + ' 이미지'}
      disabled={uploading}
    >
      <div className="ci-header">
        <strong>
          연결된 이미지 <span>{linked.length}</span>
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
          {picker ? '갤러리 닫기' : '공용 갤러리'}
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
                  aria-label="공용 이미지 검색"
                  placeholder="참조키 또는 사용 지침으로 검색"
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                />
              </label>
              {matches.length ? (
                <>
                  <small>이미지를 선택하면 이 인물에게 연결됩니다.</small>
                  <Thumbnails pictures={matches} pick={choose} />
                </>
              ) : (
                <small>검색 결과가 없습니다.</small>
              )}
            </>
          ) : (
            <small>연결할 공용 이미지가 없습니다. 아래에서 새 이미지를 추가하세요.</small>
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
          {uploading ? '이미지 추가 중…' : dragging ? '여기에 놓으세요' : '이미지 추가'}
          <small>클릭하거나 파일을 끌어 놓으세요. 한 장당 최대 10MB</small>
        </span>
      </button>
      {!current ? (
        <small>인물의 표정이나 행동에 맞는 이미지를 연결하고 대화에서 사용할 장면을 지정하세요.</small>
      ) : (
        <>
          {linked.length > 1 && <Thumbnails pictures={linked} selected={current.id} pick={choose} />}
          <div className="ci-edit">
            <img className="ci-preview" src={current.url} alt={current.name} />
            <label className="field">
              참조키
              <input
                maxLength={100}
                value={current.name}
                readOnly={!!current.expressionId}
                aria-invalid={!!issue}
                onChange={(event) => update(current, { name: event.target.value })}
              />
              {issue ? <small role="alert">{issue}</small> : <code title={markup}>{markup}</code>}
              {current.expressionId && <small>이전 대화에도 쓰이는 고정 참조키입니다.</small>}
            </label>
            <label className="field ci-hint">
              이미지 사용 지침
              <textarea
                rows={3}
                maxLength={2000}
                value={current.description ?? ''}
                placeholder="예) 오랜만에 만난 상대에게 미소를 지을 때"
                onChange={(event) => update(current, { description: event.target.value })}
              />
            </label>
          </div>
          <div className="ci-actions">
            <button
              type="button"
              title={current.expressionId ? '이전 대화에서만 표시합니다.' : '공용 갤러리에 남겨 둡니다.'}
              onClick={() =>
                current.expressionId
                  ? change(images.map((i) => (i === current ? retireExpression(i) : i)))
                  : update(current, { characterId: undefined })
              }
            >
              <Link2Off size={15} />
              {current.expressionId ? '표정 제외' : '연결 해제'}
            </button>
            <button type="button" className="secondary" disabled={!!issue} onClick={() => insert(markup)}>
              <Plus size={15} />첫 장면에 삽입
            </button>
          </div>
        </>
      )}
    </fieldset>
  )
}
