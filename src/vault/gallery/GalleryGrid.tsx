import { t, locale } from '../../i18n/index.ts'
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
            {selected.length === listed.length ? t('common.clearSelection') : t('common.selectAll')}
          </button>
        )}
        {selected.length ? (
          <>
            <button type="button" className="gal-count" onClick={() => select(new Set())}>
              {t('asset.gallery.selected', selected.length)}
              <X size={14} />
            </button>
            <div className="gal-tools">
              <button type="button" onClick={() => open('move')}>
                <FolderInput size={15} />
                {t('editor.reorder.move')}
              </button>
              <button type="button" onClick={() => open(selected.length === 1 ? 'rename' : 'batch')}>
                <Pencil size={15} />
                {selected.length === 1 ? t('asset.manage.renameFile') : t('asset.gallery.batchEdit')}
              </button>
              <button type="button" onClick={() => open('remove')}>
                <Trash2 size={15} />
                {t('common.delete')}
              </button>
            </div>
          </>
        ) : (
          <>
            <small>
              {term ? t('common.searchResults') : t('asset.gallery.includeSubfolders')}
              {t('asset.gallery.total', listed.length.toLocaleString(locale()))}
            </small>
            {!!template && folder && (
              <button type="button" onClick={() => open('template')}>
                <Clipboard size={15} />
                {pick ? t('asset.gallery.insertFolderTemplate') : t('asset.gallery.copyFolderTemplate')}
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
            <h3>{term ? t('common.noSearchResults') : t('asset.gallery.dropHint')}</h3>
            <small>{term ? t('asset.gallery.noMatchesHint') : t('asset.gallery.uploadHint')}</small>
            {term && (
              <button type="button" className="secondary" onClick={() => search('')}>
                {t('asset.gallery.clearSearch')}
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
                  aria-label={
                    pick
                      ? t('asset.gallery.insertNamed', item.path)
                      : t('asset.gallery.inspectNamed', item.path)
                  }
                  onClick={() => inspect(item)}
                >
                  <img loading="lazy" alt="" src={item.url} draggable={false} />
                  <b>{fileName(item.path)}</b>
                  <small>{parent(item.path) || t('asset.manage.root')}</small>
                </button>
                {!pick && (
                  <>
                    <input
                      type="checkbox"
                      checked={selection.has(item.id)}
                      onChange={() => toggle(item.id)}
                      aria-label={t('asset.gallery.selectNamed', item.path)}
                    />
                    <button
                      type="button"
                      className="gal-copy"
                      title={t('asset.details.copyMarkdown')}
                      aria-label={t('asset.gallery.copyNamedMarkdown', item.path)}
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
        <small>{pick ? t('asset.gallery.insertHint') : t('asset.gallery.inspectHint')}</small>
        {listed.length > pageSize && (
          <div className="gal-tools">
            <button type="button" disabled={!activePage} onClick={() => jump(activePage - 1)}>
              {t('editor.list.previous')}
            </button>
            <small>
              {activePage + 1} / {Math.ceil(listed.length / pageSize)}
            </small>
            <button
              type="button"
              disabled={(activePage + 1) * pageSize >= listed.length}
              onClick={() => jump(activePage + 1)}
            >
              {t('editor.list.next')}
            </button>
          </div>
        )}
      </div>
    </>
  )
}
