import { Clipboard, Copy, FolderInput, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import {
  imageMarkdown,
  resolveAssets,
  type Gallery,
  type GalleryItem,
} from '../../../shared/works/gallery.ts'
import { fileName, imageURL } from './galleryPaths.ts'
import type { GalleryListing } from './useGalleryListing.ts'

export type Change = 'create' | 'folder' | 'rename' | 'move' | 'batch' | 'removeFolder' | 'remove' | 'replace'
export type Overlay = Change | 'detail' | 'template'
export const titles: Record<Overlay, string> = {
  create: '새 폴더',
  folder: '폴더 이름과 위치 변경',
  rename: '파일명 변경',
  move: '다른 폴더로 이동',
  batch: '파일명 일괄 변경',
  removeFolder: '폴더 삭제',
  remove: '이미지 삭제',
  replace: '이미지 교체',
  detail: '이미지 정보',
  template: '폴더 출력 양식',
}

export function Usage({ items, data }: { items: GalleryItem[]; data: Gallery }) {
  const usage = [...new Set(items.flatMap((i) => data.usage[i.id] ?? []))]
  return (
    <div className="gal-usage">
      <b>사용처 · {usage.length}</b>
      {usage.length ? (
        <div>
          {usage.map((name) => (
            <small key={name}>{name}</small>
          ))}
        </div>
      ) : (
        <small>연결한 곳이 없습니다.</small>
      )}
    </div>
  )
}

type ImageDetailsProps = {
  data: Gallery
  selected: GalleryItem[]
  copy: (value: string) => void
  open: (action: Overlay) => void
}

export function ImageDetails({ data, selected, copy, open }: ImageDetailsProps) {
  const current = selected[0]
  if (!current) return null
  return (
    <>
      <img className="gal-preview" src={current.url} alt={fileName(current.path)} />
      <div className="field">
        <b>{current.path}</b>
        <code>{imageMarkdown(current.path)}</code>
        <small>URL은 실행 중인 이 앱에서만 열립니다. 마크다운은 포트가 바뀌어도 쓸 수 있습니다.</small>
      </div>
      <div className="gal-tools">
        <button className="secondary" type="button" onClick={() => copy(imageURL(current.path))}>
          <Copy size={15} />
          URL 복사
        </button>
        <button className="primary" type="button" onClick={() => copy(imageMarkdown(current.path))}>
          <Clipboard size={15} />
          마크다운 복사
        </button>
      </div>
      <Usage items={selected} data={data} />
      <div className="gal-tools">
        <button type="button" onClick={() => open('rename')}>
          <Pencil size={15} />
          파일명 변경
        </button>
        <button type="button" onClick={() => open('move')}>
          <FolderInput size={15} />
          이동
        </button>
        <button type="button" onClick={() => open('replace')}>
          <RefreshCw size={15} />
          교체
        </button>
        <button type="button" onClick={() => open('remove')}>
          <Trash2 size={15} />
          삭제
        </button>
      </div>
    </>
  )
}

type FolderTemplateProps = {
  data: Gallery
  listing: GalleryListing
  output: (markup: string) => void
  pick: boolean
}

export function FolderTemplate({ data, listing, output, pick }: FolderTemplateProps) {
  const { template, templates, changeSample } = listing
  const templateBindings = resolveAssets(template, data.items).assets
  return (
    <>
      <label className="field">
        경로 양식
        <select value={template} onChange={(e) => changeSample(e.target.value)}>
          {[...templates].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <code>{template}</code>
      <small>
        이 양식에 맞는 이미지 {templateBindings.length}장입니다. 프롬프트에 코드별 의미를 함께 적어 주세요.
      </small>
      <button
        type="button"
        className="primary"
        disabled={!templateBindings.length}
        onClick={() => output(template)}
      >
        {pick ? '양식 삽입' : '마크다운 복사'}
      </button>
    </>
  )
}
