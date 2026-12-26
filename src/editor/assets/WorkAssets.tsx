import { t } from '../../i18n/index.ts'
import { useEffect, useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Images, Link2 } from 'lucide-react'
import {
  assetPath,
  galleryKey,
  resolveAssets,
  type AssetBinding,
  type Gallery,
} from '../../../shared/works/gallery.ts'
import { request, errorText } from '../../shared/api/api.ts'
import { GalleryPicker } from '../../vault/gallery/Gallery.tsx'
import { Modal } from '../../shared/ui/Modal.tsx'

type Props = {
  fieldId: string
  text: string
  assets?: AssetBinding[]
  change: (assets: AssetBinding[], text?: string) => void
}

// Only add files selected in the picker or confirmed by the author.
// Never resolve an imported work against the personal gallery in the background.
export function WorkAssets({ fieldId, text, assets, change }: Props) {
  const [picking, pick] = useState(false)
  const [error, fail] = useState('')
  const [review, open] = useState(false)
  const resolved = useMemo(() => resolveAssets(text, [], assets), [text, assets])
  const linked = resolved.assets.length
  const missing = resolved.missing.length
  const snapshots = useMemo(() => new Map(assets?.map((item) => [galleryKey(item.path), item])), [assets])

  function apply(items: AssetBinding[], next?: string) {
    const merged = new Map(snapshots)
    for (const { path, url } of items) merged.set(galleryKey(path), { path, url })
    change([...merged.values()], next)
  }

  function insert(markdown: string, bindings: AssetBinding[]) {
    const field = document.getElementById(fieldId)
    if (!(field instanceof HTMLTextAreaElement)) return
    const start = field.selectionStart
    const next = text.slice(0, start) + markdown + text.slice(field.selectionEnd)
    if (next.length > field.maxLength) {
      fail(t('editor.image.pathTooLong'))
      return
    }
    const conflicts = bindings.filter(({ path, url }) => {
      const old = snapshots.get(galleryKey(path))
      return old && old.url !== url
    })
    if (conflicts.length && !confirm(t('editor.image.confirmReplacePaths', conflicts.length))) return
    apply(bindings, next)
    requestAnimationFrame(() => {
      field.focus()
      field.setSelectionRange(start + markdown.length, start + markdown.length)
    })
  }
  return (
    <>
      <div className="work-assets row">
        <button
          className="secondary"
          type="button"
          title={t('editor.image.markdownHint')}
          onClick={() => {
            fail('')
            pick(true)
          }}
        >
          <Images size={15} />
          {t('editor.image.insert')}
        </button>
        {!!(linked || missing) && (
          <button
            className="work-assets-check"
            type="button"
            onClick={() => {
              fail('')
              open(true)
            }}
          >
            <Link2 size={14} />
            {t('editor.image.linkedCount', linked)}
            {!!missing && <b>{t('editor.image.unlinkedCount', missing)}</b>}
            <span>{missing ? t('editor.image.checkAndLink') : t('editor.image.checkPaths')}</span>
          </button>
        )}
      </div>
      {error && (
        <small role="alert" className="error">
          {error}
        </small>
      )}
      {picking && <GalleryPicker close={() => pick(false)} onPick={insert} />}
      {review &&
        createPortal(
          <AssetReview
            text={text}
            snapshots={snapshots}
            close={() => open(false)}
            save={(items) => {
              apply(items)
              open(false)
            }}
          />,
          document.body,
        )}
    </>
  )
}

function AssetReview({
  text,
  snapshots,
  close,
  save,
}: {
  text: string
  snapshots: Map<string, AssetBinding>
  close: () => void
  save: (items: AssetBinding[]) => void
}) {
  const [error, fail] = useState('')
  const [items, loaded] = useState<Gallery['items']>()
  const [replace, setReplace] = useState(false)
  const [limit, show] = useState(60)
  useEffect(() => {
    let live = true
    request<Gallery>('gallery').then(
      (data) => {
        if (live) loaded(data.items)
      },
      (e) => {
        if (live) fail(errorText(e))
      },
    )
    return () => {
      live = false
    }
  }, [])
  const { rows, missing, changed, additions } = useMemo(() => {
    const current = new Map(items?.map((item) => [galleryKey(item.path), item]))
    const { assets, missing } = resolveAssets(text, items ?? [], [...snapshots.values()])
    const rows = assets.map(({ path, url }) => {
      const key = galleryKey(path)
      const old = snapshots.get(key)
      const replacement = current.get(key)
      const changed = !!old && !!replacement && old.url !== replacement.url
      return { path, url, changed, replacement, added: !old }
    })
    rows.sort((a, b) => Number(b.added) - Number(a.added) || Number(b.changed) - Number(a.changed))
    return {
      rows,
      missing,
      changed: rows.filter((r) => r.changed).length,
      additions: rows.filter((r) => r.added).length,
    }
  }, [items, snapshots, text])
  const count = additions + (replace ? changed : 0)
  return (
    <Modal title={t('editor.image.checkTitle')} close={close}>
      {!items ? (
        <p className={error ? 'error' : 'hint'}>{error || t('editor.image.loadingList')}</p>
      ) : (
        <div className="stack">
          <p className="hint">{t('editor.image.linkHint')}</p>
          {!!missing.length && (
            <div className="error work-assets-missing">
              {t('editor.image.missingPaths', missing.length)}
              <div>{missing.map(assetPath).join('\n')}</div>
            </div>
          )}
          {!!changed && (
            <label className="row">
              <input type="checkbox" checked={replace} onChange={(e) => setReplace(e.target.checked)} />
              {t('editor.image.replaceMatching', changed)}
            </label>
          )}
          {!!rows.length && (
            <div className="work-assets-list">
              {rows.slice(0, limit).map((row) => (
                <div className="row" key={row.path}>
                  <img loading="lazy" src={row.url} alt="" />
                  {row.changed && (
                    <img loading="lazy" src={row.replacement?.url} alt={t('editor.image.candidate')} />
                  )}
                  <span>{assetPath(row.path)}</span>
                  <small>
                    {row.added
                      ? t('editor.image.pendingAdd')
                      : row.changed && replace
                        ? t('editor.image.pendingReplace')
                        : t('editor.image.keepExisting')}
                  </small>
                </div>
              ))}
              {rows.length > limit && (
                <button className="secondary" type="button" onClick={() => show(limit + 60)}>
                  {t('editor.image.showMore', limit, rows.length)}
                </button>
              )}
            </div>
          )}
          <div className="row">
            <span className="spacer" />
            <button type="button" className="secondary" onClick={close}>
              {t('common.close')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={!count}
              onClick={() =>
                save(
                  rows.map((row) => ({
                    path: row.path,
                    url: replace && row.changed ? row.replacement!.url : row.url,
                  })),
                )
              }
            >
              {t('editor.image.linkSelected', count)}
            </button>
          </div>
        </div>
      )}
    </Modal>
  )
}
