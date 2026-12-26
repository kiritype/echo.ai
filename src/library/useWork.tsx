import { t } from '../i18n/index.ts'
import { useEffect, useState } from 'react'
import type { Card, CardSummary } from '../../shared/types.ts'
import { errorText, request } from '../shared/api/api.ts'

// Only a full work may enter the editor, a room, or the opening selector.
// While the same work is refreshed keep the editor mounted with its own draft.
export function useWork(card?: CardSummary | Card, mode: 'edit' | 'chat' | 'start' | 'detail' = 'detail') {
  const [loaded, setLoaded] = useState<Card>()
  const [failure, fail] = useState<{ key: string; message: string }>()
  const [attempt, retry] = useState(0)
  const supplied = card && 'prompt' in card ? card : undefined
  const id = card?.id
  const key = id + '/' + card?.updated
  const current = card && loaded?.id === id ? loaded : undefined
  const ready = !!(current && card && (mode === 'edit' || current.updated >= card.updated))
  useEffect(() => {
    if (supplied || !id) {
      setLoaded(supplied)
      return
    }
    if (ready) return
    const controller = new AbortController()
    fail(undefined)
    request<Card>('library?view=work&id=' + encodeURIComponent(id), undefined, controller.signal)
      .then((work) => {
        if (work.id !== id || !('prompt' in work) || work.updated < (card?.updated ?? 0))
          throw Error(t('library.storyUnavailable'))
        if (!controller.signal.aborted) setLoaded(work)
      })
      .catch((e) => {
        if (!controller.signal.aborted) fail({ key, message: errorText(e) })
      })
    return () => controller.abort()
  }, [id, key, supplied, ready, attempt])
  // A refresh must never unmount an open message or memory editor.
  const available = supplied ?? (ready || mode === 'chat' || mode === 'start' ? current : undefined)
  const work =
    available && card && card.favorite !== available.favorite
      ? { ...available, favorite: card.favorite }
      : available
  const refreshError =
    work && !ready && !supplied && failure?.key === key ? (
      <button className="toast" onClick={() => retry((i) => i + 1)}>
        {t('library.refreshFailedPrefix')} {failure.message} {t('common.reload')}
      </button>
    ) : null
  const pending = !work && card && (
    <div className="empty">
      {failure?.key === key ? (
        <div role="alert">
          {failure.message}{' '}
          <button className="secondary" onClick={() => retry((i) => i + 1)}>
            {t('common.reload')}
          </button>
        </div>
      ) : (
        <span role="status">{t('library.loadingStory')}</span>
      )}
    </div>
  )
  return { work, pending, refreshError, refreshing: !!work && !ready && !supplied }
}
