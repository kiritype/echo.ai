import { t } from '../../i18n/index.ts'
import { useRef } from 'react'
import {
  ArrowLeft,
  ChevronRight,
  Copy,
  FolderPlus,
  FolderUp,
  ImagePlus,
  Pencil,
  RefreshCw,
  Search,
  Trash2,
} from 'lucide-react'
import { imageURL, parent } from './galleryPaths.ts'
import { imageAccept } from '../../shared/api/files.ts'
import { titles, type Overlay } from './GalleryDetails.tsx'
import type { GalleryListing } from './useGalleryListing.ts'

type Props = {
  listing: GalleryListing
  folder: string
  pick: boolean
  go: (folder: string) => void
  copy: (value: string) => void
  open: (action: Overlay) => void
  refresh: () => void
  uploadInput: (input: HTMLInputElement) => void
}

export function GalleryToolbar({ listing, folder, pick, go, copy, open, refresh, uploadInput }: Props) {
  const { query, search, jump, select } = listing
  const files = useRef<HTMLInputElement>(null)
  const directories = useRef<HTMLInputElement>(null)
  const parts = folder ? folder.split('/') : []
  return (
    <>
      <input
        type="file"
        hidden
        multiple
        accept={imageAccept}
        ref={files}
        aria-label={t('asset.gallery.chooseFiles')}
        onChange={(e) => uploadInput(e.currentTarget)}
      />
      <input
        type="file"
        hidden
        multiple
        webkitdirectory=""
        ref={directories}
        aria-label={t('asset.gallery.chooseFolder')}
        onChange={(e) => uploadInput(e.currentTarget)}
      />
      <div className="gal-bar">
        <div className="gal-crumbs">
          {folder && (
            <button
              type="button"
              className="icon"
              title={t('asset.gallery.parentFolder')}
              aria-label={t('asset.gallery.parentFolder')}
              onClick={() => go(parent(folder))}
            >
              <ArrowLeft size={17} />
            </button>
          )}
          <button type="button" onClick={() => go('')}>
            {t('asset.gallery.all')}
          </button>
          {parts.map((part, index) => (
            <span key={index}>
              <ChevronRight size={14} />
              <button type="button" title={part} onClick={() => go(parts.slice(0, index + 1).join('/'))}>
                {part}
              </button>
            </span>
          ))}
        </div>
        <div className="gal-tools">
          {folder && (
            <button
              type="button"
              className="icon"
              title={t('asset.gallery.copyFolderUrl')}
              aria-label={t('asset.gallery.copyFolderUrl')}
              onClick={() => copy(imageURL(folder) + '/')}
            >
              <Copy size={16} />
            </button>
          )}
          {folder && !pick && (
            <>
              <button
                type="button"
                className="icon"
                title={t(titles.folder)}
                aria-label={t(titles.folder)}
                onClick={() => open('folder')}
              >
                <Pencil size={16} />
              </button>
              <button
                type="button"
                className="icon"
                title={t(titles.removeFolder)}
                aria-label={t(titles.removeFolder)}
                onClick={() => open('removeFolder')}
              >
                <Trash2 size={16} />
              </button>
            </>
          )}
          <button
            type="button"
            className="icon"
            title={t('common.refresh')}
            aria-label={t('common.refresh')}
            onClick={refresh}
          >
            <RefreshCw size={16} />
          </button>
        </div>
      </div>
      <div className="gal-bar gal-controls">
        <label className="search">
          <Search size={16} />
          <input
            type="search"
            placeholder={t('asset.gallery.searchPlaceholder')}
            aria-label={t('asset.gallery.search')}
            value={query}
            onChange={(e) => {
              search(e.target.value)
              jump(0)
              select(new Set())
            }}
          />
        </label>
        <div className="gal-tools">
          <button type="button" className="secondary gal-create" onClick={() => open('create')}>
            <FolderPlus size={16} />
            {t('asset.folder.create')}
          </button>
          <button type="button" className="secondary" onClick={() => directories.current?.click()}>
            <FolderUp size={16} />
            {t('asset.gallery.uploadFolder')}
          </button>
          <button type="button" className="primary" onClick={() => files.current?.click()}>
            <ImagePlus size={16} />
            {t('asset.gallery.uploadFiles')}
          </button>
        </div>
      </div>
    </>
  )
}
