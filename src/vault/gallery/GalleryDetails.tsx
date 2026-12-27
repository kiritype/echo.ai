import { t, localizeMessage, type MessageKey } from '../../i18n/index.ts'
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
export const titles: Record<Overlay, MessageKey> = {
  create: 'asset.folder.create',
  folder: 'asset.manage.renameFolder',
  rename: 'asset.manage.renameFile',
  move: 'asset.manage.move',
  batch: 'asset.manage.batchRename',
  removeFolder: 'vault.folder.delete',
  remove: 'gallery.deleteImage',
  replace: 'editor.image.replace',
  detail: 'asset.details.title',
  template: 'asset.details.folderTemplate',
}

export function Usage({ items, data }: { items: GalleryItem[]; data: Gallery }) {
  const usage = [...new Set(items.flatMap((i) => data.usage[i.id] ?? []))]
  return (
    <div className="gal-usage">
      <b>{t('asset.details.usageCount', usage.length)}</b>
      {usage.length ? (
        <div>
          {usage.map((name) => (
            <small key={name}>{localizeMessage(name)}</small>
          ))}
        </div>
      ) : (
        <small>{t('asset.details.noUsage')}</small>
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
        <small>{t('asset.details.urlHint')}</small>
      </div>
      <div className="gal-tools">
        <button className="secondary" type="button" onClick={() => copy(imageURL(current.path))}>
          <Copy size={15} />
          {t('asset.details.copyUrl')}
        </button>
        <button className="primary" type="button" onClick={() => copy(imageMarkdown(current.path))}>
          <Clipboard size={15} />
          {t('asset.details.copyMarkdown')}
        </button>
      </div>
      <Usage items={selected} data={data} />
      <div className="gal-tools">
        <button type="button" onClick={() => open('rename')}>
          <Pencil size={15} />
          {t('asset.manage.renameFile')}
        </button>
        <button type="button" onClick={() => open('move')}>
          <FolderInput size={15} />
          {t('editor.reorder.move')}
        </button>
        <button type="button" onClick={() => open('replace')}>
          <RefreshCw size={15} />
          {t('editor.action.replace')}
        </button>
        <button type="button" onClick={() => open('remove')}>
          <Trash2 size={15} />
          {t('common.delete')}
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
        {t('asset.details.pathTemplate')}
        <select value={template} onChange={(e) => changeSample(e.target.value)}>
          {[...templates].map((t) => (
            <option key={t}>{t}</option>
          ))}
        </select>
      </label>
      <code>{template}</code>
      <small>{t('asset.details.matchHint', templateBindings.length)}</small>
      <button
        type="button"
        className="primary"
        disabled={!templateBindings.length}
        onClick={() => output(template)}
      >
        {pick ? t('asset.details.insertTemplate') : t('asset.details.copyMarkdown')}
      </button>
    </>
  )
}
