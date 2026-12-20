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
    if (
      !confirm(
        `같은 경로에서 바뀐 이미지 ${replacements.length}장을 현재 파일로 교체할까요? 저장 전에는 취소할 수 있습니다.`,
      )
    )
      return
    edit({ assets: assets.map((item) => ({ ...item, url: current.get(galleryKey(item.path)) ?? item.url })) })
  }
  return (
    <details className="av-section av-assets" onToggle={(e) => show(e.currentTarget.open)}>
      <summary>
        <Images size={15} />
        이미지 경로
        <small>
          {assets.length}장{added.length > 0 && ` · 새 연결 ${added.length}장`}
          {changed.length > 0 && ` · 이전 파일 ${changed.length}장`}
          {missing.length > 0 && <strong> · 누락 {missing.length}개</strong>}
        </small>
      </summary>
      {expanded && (
        <div className="stack">
          {missing.length > 0 && (
            <div className="av-warning">
              <b>다음 경로에 이미지가 없습니다. 원문은 그대로 저장할 수 있습니다.</b>
              <div className="av-paths">
                {missing.map((path) => (
                  <code key={path}>{path}</code>
                ))}
              </div>
            </div>
          )}
          {changed.length > 0 && (
            <div className="row">
              <small>이동하거나 교체한 이미지는 기존 파일을 유지합니다.</small>
              {replacements.length > 0 && (
                <button className="secondary" type="button" onClick={relink}>
                  <RefreshCw size={14} /> 현재 파일로 다시 연결 · {replacements.length}장
                </button>
              )}
            </div>
          )}
          {added.length > 0 && (
            <div className="row">
              <small>
                저장하면 아래에 표시된 이미지를 연결합니다. 작품에 추가하면 작품 ZIP에 이 파일들이 포함됩니다.
              </small>
              {!dirty && (
                <button type="button" className="secondary" onClick={() => edit({ assets })}>
                  새 이미지 {added.length}장 연결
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
                    {old.has(item.path) ? '이전 파일' : fresh.has(item.path) ? '새 연결' : '연결됨'}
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
