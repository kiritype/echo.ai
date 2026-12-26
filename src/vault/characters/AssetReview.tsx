import { t } from '../../i18n/index.ts'
import { useState } from 'react'
import { Images, RefreshCw } from 'lucide-react'
import { galleryKey } from '../../../shared/works/gallery.ts'
import type { Edit, Links } from './actorDraft.ts'

export function AssetReview({ links, edit, dirty }: { links: Links; edit: Edit; dirty: boolean }) {
  const [expanded, show] = useState(false)
  const { assets, missing, changed, replacements, added, current } = links
  if (!missing.length && !assets.length) return null
  const old = new Set(changed.map((item) => item.path))
  const fresh = new Set(added.map((item) => item.path))
  function relink() {
    if (!confirm(t('vault.actorImages.confirmReplace', replacements.length))) return
    edit({ assets: assets.map((item) => ({ ...item, url: current.get(galleryKey(item.path)) ?? item.url })) })
  }
  return (
    <details className="av-section av-assets" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <Images size={15} />
        {t('vault.actorImages.path')}
        <small>
          {t('vault.actorImages.count', assets.length)}
          {added.length > 0 && t('vault.actorImages.newCount', added.length)}
          {changed.length > 0 && t('vault.actorImages.previousCount', changed.length)}
          {missing.length > 0 && <strong>{t('vault.actorImages.missingCount', missing.length)}</strong>}
        </small>
      </summary>
      {expanded && (
        <div className="stack">
          {missing.length > 0 && (
            <div className="av-warning">
              <b>{t('vault.actorImages.missingHint')}</b>
              <div className="av-paths">
                {missing.map((path) => (
                  <code key={path}>{path}</code>
                ))}
              </div>
            </div>
          )}
          {changed.length > 0 && (
            <div className="row">
              <small>{t('vault.actorImages.preserveHint')}</small>
              {replacements.length > 0 && (
                <button className="secondary" type="button" onClick={relink}>
                  <RefreshCw size={14} />
                  {t('vault.actorImages.relink', replacements.length)}
                </button>
              )}
            </div>
          )}
          {added.length > 0 && (
            <div className="row">
              <small>{t('vault.actorImages.saveHint')}</small>
              {!dirty && (
                <button type="button" className="secondary" onClick={() => edit({ assets })}>
                  {t('vault.actorImages.linkNew', added.length)}
                </button>
              )}
            </div>
          )}
          {assets.length > 0 && (
            <div className="av-paths">
              {assets.map((item) => (
                <div key={item.path} className="av-path">
                  <img src={item.url} alt="" loading="lazy" />
                  <code>{item.path}</code>
                  <small>
                    {old.has(item.path)
                      ? t('vault.actorImages.previous')
                      : fresh.has(item.path)
                        ? t('vault.actorImages.newLink')
                        : t('vault.actorImages.linked')}
                  </small>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </details>
  )
}
