import {
  ChevronRight,
  Clipboard,
  Copy,
  Folder,
  FolderInput,
  Images,
  Pencil,
  SquareCheck,
  Trash2,
  X,
} from 'lucide-react'
import { galleryKey, imageMarkdown, type GalleryItem } from '../../../shared/works/gallery.ts'
import type { Overlay } from './GalleryDetails.tsx'
import { fileName, parent } from './galleryPaths.ts'
import { pageSize, type GalleryListing } from './useGalleryListing.ts'

type Props = {
  listing: GalleryListing
  folder: string
  pick: boolean
  go: (folder: string) => void
  copy: (value: string) => void
  open: (action: Overlay) => void
  inspect: (item: GalleryItem) => void
}

export function GalleryGrid({ listing, folder, pick, go, copy, open, inspect }: Props) {
  const {
    search,
    selection,
    select,
    toggle,
    jump,
    activePage,
    scroller,
    term,
    folders,
    listed,
    selected,
    template,
  } = listing
  const subfolders = folders.filter(
    (dir) => parent(dir) === folder && (!term || galleryKey(dir).includes(term)),
  )
  return (
    <>
      <div className="gal-bar gal-selection">
        {!pick && !!listed.length && (
          <button
            type="button"
            aria-pressed={selected.length === listed.length}
            onClick={() =>
              select(selected.length === listed.length ? new Set() : new Set(listed.map((i) => i.id)))
            }
          >
            <SquareCheck size={16} />
            {selected.length === listed.length ? '전체 해제' : '전체 선택'}
          </button>
        )}
        {selected.length ? (
          <>
            <button type="button" className="gal-count" onClick={() => select(new Set())}>
              {selected.length}장 선택 <X size={14} />
            </button>
            <div className="gal-tools">
              <button type="button" onClick={() => open('move')}>
                <FolderInput size={15} />
                이동
              </button>
              <button type="button" onClick={() => open(selected.length === 1 ? 'rename' : 'batch')}>
                <Pencil size={15} />
                {selected.length === 1 ? '파일명 변경' : '일괄 변경'}
              </button>
              <button type="button" onClick={() => open('remove')}>
                <Trash2 size={15} />
                삭제
              </button>
            </div>
          </>
        ) : (
          <>
            <small>
              {term ? '검색 결과' : '하위 폴더 포함'} {listed.length.toLocaleString()}장
            </small>
            {!!template && folder && (
              <button type="button" onClick={() => open('template')}>
                <Clipboard size={15} />
                {pick ? '폴더 양식 삽입' : '폴더 양식 복사'}
              </button>
            )}
          </>
        )}
      </div>
      <div className="gal-scroll" ref={scroller}>
        {!!subfolders.length && (
          <div className="gal-folders">
            {subfolders.map((dir) => (
              <button key={dir} type="button" title={dir} onClick={() => go(dir)}>
                <Folder size={17} />
                <span>{fileName(dir)}</span>
                <ChevronRight size={14} />
              </button>
            ))}
          </div>
        )}
        {!listed.length && !subfolders.length ? (
          <div className="gal-empty">
            <span>
              <Images size={34} />
            </span>
            <h3>{term ? '검색 결과가 없습니다.' : '이미지나 폴더를 여기로 끌어 놓으세요.'}</h3>
            <small>
              {term
                ? '다른 검색어나 상위 폴더에서 찾아보세요.'
                : '파일명과 폴더 구조를 그대로 유지합니다. JPG, PNG, GIF, WebP, AVIF · 각 10MB 이하'}
            </small>
            {term && (
              <button type="button" className="secondary" onClick={() => search('')}>
                검색 해제
              </button>
            )}
          </div>
        ) : (
          <div className="gal-grid">
            {listed.slice(activePage * pageSize, (activePage + 1) * pageSize).map((item) => (
              <div key={item.id} className="gal-tile" data-selected={selection.has(item.id)}>
                <button
                  type="button"
                  className="gal-file"
                  title={item.path}
                  aria-label={item.path + (pick ? ' 삽입' : ' 정보')}
                  onClick={() => inspect(item)}
                >
                  <img loading="lazy" alt="" src={item.url} draggable={false} />
                  <b>{fileName(item.path)}</b>
                  <small>{parent(item.path) || '최상위'}</small>
                </button>
                {!pick && (
                  <>
                    <input
                      type="checkbox"
                      checked={selection.has(item.id)}
                      onChange={() => toggle(item.id)}
                      aria-label={item.path + ' 선택'}
                    />
                    <button
                      type="button"
                      className="gal-copy"
                      title="마크다운 복사"
                      aria-label={item.path + ' 마크다운 복사'}
                      onClick={() => copy(imageMarkdown(item.path))}
                    >
                      <Copy size={15} />
                    </button>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
      <div className="gal-bar gal-foot">
        <small>
          {pick
            ? '이미지를 선택하면 커서 위치에 마크다운이 들어갑니다.'
            : '이미지를 눌러 경로와 사용처를 확인하세요.'}
        </small>
        {listed.length > pageSize && (
          <div className="gal-tools">
            <button type="button" disabled={!activePage} onClick={() => jump(activePage - 1)}>
              이전
            </button>
            <small>
              {activePage + 1} / {Math.ceil(listed.length / pageSize)}
            </small>
            <button
              type="button"
              disabled={(activePage + 1) * pageSize >= listed.length}
              onClick={() => jump(activePage + 1)}
            >
              다음
            </button>
          </div>
        )}
      </div>
    </>
  )
}
