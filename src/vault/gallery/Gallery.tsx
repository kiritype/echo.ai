import { t, useLocale } from '../../i18n/index.ts'
import { useEffect, useRef, useState, type DragEvent } from 'react'
import { createPortal } from 'react-dom'
import { Check, ImagePlus } from 'lucide-react'
import {
  imageMarkdown,
  resolveAssets,
  type AssetBinding,
  type Gallery,
  type GalleryItem,
} from '../../../shared/works/gallery.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { upload } from '../../shared/api/files.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { FolderRail } from './FolderRail.tsx'
import { ChangeForm } from './GalleryChangeForm.tsx'
import { FolderTemplate, ImageDetails, titles, type Overlay } from './GalleryDetails.tsx'
import { GalleryGrid } from './GalleryGrid.tsx'
import { GalleryToolbar } from './GalleryToolbar.tsx'
import { validate, withParents } from './galleryPaths.ts'
import { droppedFiles, fileEntries, planFiles, type FileEntry } from './galleryUploads.ts'
import { useGalleryListing } from './useGalleryListing.ts'

type PickImage = (markdown: string, assets: AssetBinding[]) => void

export function GalleryPage({ onDirty }: { onDirty: (value: boolean) => void }) {
  return <GalleryBrowser onDirty={onDirty} />
}

export function GalleryPicker({ onPick, close }: { onPick: PickImage; close: () => void }) {
  useLocale()
  const [busy, setBusy] = useState(false)
  return createPortal(
    <Modal
      width={870}
      title={t('editor.image.insert')}
      close={() => {
        if (!busy) close()
      }}
    >
      <GalleryBrowser
        onDirty={setBusy}
        pick={(markup, assets) => {
          onPick(markup, assets)
          close()
        }}
      />
    </Modal>,
    document.body,
  )
}

function GalleryBrowser({ onDirty, pick }: { onDirty: (v: boolean) => void; pick?: PickImage }) {
  useLocale()
  const [gallery, store] = useState<Gallery>()
  const [failure, report] = useState('')
  const [loading, reload] = useState(0)
  const [folder, choose] = useState('')
  const [overlay, show] = useState<Overlay>()
  const [notice, say] = useState('')
  const [busy, wait] = useState('')
  const [uploading, setUploading] = useState(false)
  const [skipped, reject] = useState<string[]>([])
  const [drop, highlight] = useState(false)
  const cancelled = useRef(false)
  const dragging = useRef(0)
  const dirty = !!busy || (!!overlay && overlay !== 'detail' && overlay !== 'template')
  useEffect(() => onDirty(dirty), [dirty, onDirty])
  useEffect(() => {
    let active = true
    request<Gallery>('gallery').then(
      (result) => {
        if (!active) return
        store(result)
        choose((old) => (result.folders.includes(old) ? old : ''))
      },
      (e) => {
        if (active) report(errorText(e))
      },
    )
    return () => {
      active = false
    }
  }, [loading])
  const listing = useGalleryListing(gallery, folder)
  const { folders, selected, selection, select, search, jump, toggle } = listing
  function refresh() {
    if (busy) return
    report('')
    say('')
    reject([])
    store(undefined)
    select(new Set())
    reload(loading + 1)
  }
  if (!gallery)
    return (
      <div className="empty">
        {failure ? (
          <>
            <p className="error">{failure}</p>
            <button type="button" className="secondary" onClick={refresh}>
              {t('vault.actorPicker.reload')}
            </button>
          </>
        ) : (
          t('asset.gallery.loading')
        )}
      </div>
    )
  const data = gallery
  function go(dir: string) {
    choose(dir)
    search('')
    select(new Set())
    jump(0)
    say('')
    report('')
    reject([])
  }
  function open(action: Overlay) {
    report('')
    say('')
    reject([])
    show(action)
  }
  async function copy(value: string) {
    try {
      await navigator.clipboard.writeText(value)
      say(value.startsWith('![') ? t('asset.gallery.markdownCopied') : t('asset.gallery.urlCopied'))
      report('')
    } catch {
      window.prompt(t('asset.gallery.copyManually'), value)
    }
  }
  function output(markup: string) {
    if (!pick) return void copy(markup)
    const bindings = resolveAssets(markup, data.items).assets
    if (!bindings.length) {
      report(t('asset.gallery.missingPath'))
      return
    }
    pick(markup, bindings)
  }
  async function save(items: GalleryItem[], nextFolders: string[], destination: string, message: string) {
    validate(nextFolders, items)
    wait(t('common.saving'))
    const next = await request<Gallery>('gallery', { revision: data.revision, items, folders: nextFolders })
    store(next)
    go(destination)
    show(undefined)
    say(message)
  }
  async function add(entries: Promise<FileEntry[]>) {
    if (busy) return
    report('')
    say('')
    reject([])
    cancelled.current = false
    wait(t('asset.upload.checking'))
    try {
      const { accepted, skipped } = planFiles(data, folder, await entries)
      const added: GalleryItem[] = []
      setUploading(true)
      for (const [index, { path, file }] of accepted.entries()) {
        if (cancelled.current) break
        wait(t('asset.upload.progress', index + 1, accepted.length))
        try {
          added.push({ id: crypto.randomUUID(), path, url: await upload(file) })
        } catch (e) {
          skipped.push(path + ' · ' + errorText(e))
        }
      }
      setUploading(false)
      if (added.length) {
        const parents = withParents(
          folders,
          added.map((i) => i.path),
        )
        await save(
          [...data.items, ...added],
          parents,
          folder,
          t('asset.upload.added', cancelled.current ? t('asset.upload.stopped') + ' ' : '', added.length),
        )
      } else if (!skipped.length) say(t('asset.upload.nothingToAdd'))
      reject(skipped)
    } catch (e) {
      report(errorText(e))
    } finally {
      setUploading(false)
      wait('')
    }
  }
  function uploadInput(input: HTMLInputElement) {
    const entries = fileEntries(Array.from(input.files ?? []))
    input.value = ''
    if (entries.length) void add(Promise.resolve(entries))
  }
  function dropped(e: DragEvent) {
    if (!e.dataTransfer.types.includes('Files')) return
    e.preventDefault()
    e.stopPropagation()
    highlight(false)
    dragging.current = 0
    if (!busy && !overlay) void add(droppedFiles(e.dataTransfer))
  }
  function inspect(item: GalleryItem) {
    if (pick) {
      output(imageMarkdown(item.path))
      return
    }
    if (selection.size > 1) return toggle(item.id)
    select(new Set([item.id]))
    open('detail')
  }
  function modalClose() {
    if (busy) return
    if (overlay === 'detail') select(new Set())
    show(undefined)
    report('')
    say('')
  }
  const feedback = (
    <>
      {failure && (
        <div className="error" role="alert">
          {failure}
        </div>
      )}
      {notice && (
        <small role="status" className="gal-note">
          <Check size={14} />
          {notice}
        </small>
      )}
    </>
  )
  return (
    <section
      className={'gal' + (pick ? ' gal-pick' : '')}
      aria-label={pick ? t('asset.gallery.select') : t('asset.gallery.global')}
      onDragEnter={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
          dragging.current++
          highlight(true)
        }
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) {
          e.preventDefault()
          e.stopPropagation()
        }
      }}
      onDragLeave={() => {
        if (--dragging.current <= 0) {
          dragging.current = 0
          highlight(false)
        }
      }}
      onDrop={dropped}
    >
      {drop && (
        <div className="gal-drop">
          <ImagePlus size={36} />
          <b>{t('asset.upload.destination', folder || t('asset.upload.root'))}</b>
        </div>
      )}
      {!pick && (
        <FolderRail
          folder={folder}
          folders={folders}
          items={data.items}
          disabled={!!busy}
          go={go}
          create={() => open('create')}
        />
      )}
      <div className="gal-body" inert={!!busy}>
        <GalleryToolbar {...{ listing, folder, go, copy, open, refresh, uploadInput }} pick={!!pick} />
        {!overlay && feedback}
        {!!skipped.length && (
          <details className="gal-skipped">
            <summary>{t('asset.upload.skipped', skipped.length)}</summary>
            {skipped.map((line, index) => (
              <p key={index}>{line}</p>
            ))}
          </details>
        )}
        <GalleryGrid {...{ listing, folder, go, copy, open, inspect }} pick={!!pick} />
      </div>
      {busy && !overlay && (
        <div className="gal-progress" role="status">
          {busy}
          {uploading && (
            <button
              type="button"
              className="secondary"
              onClick={() => {
                cancelled.current = true
              }}
            >
              {t('asset.upload.saveProgress')}
            </button>
          )}
        </div>
      )}
      {overlay &&
        createPortal(
          <Modal title={t(titles[overlay])} close={modalClose} width={520}>
            <div className="gal-modal stack">
              {overlay === 'template' ? (
                <FolderTemplate {...{ data, listing, output }} pick={!!pick} />
              ) : overlay === 'detail' ? (
                <ImageDetails {...{ data, selected, copy, open }} />
              ) : (
                <ChangeForm
                  action={overlay}
                  data={data}
                  selected={selected}
                  folder={folder}
                  folders={folders}
                  busy={busy}
                  wait={wait}
                  report={report}
                  save={save}
                  close={modalClose}
                />
              )}
              {feedback}
            </div>
          </Modal>,
          document.body,
        )}
    </section>
  )
}
