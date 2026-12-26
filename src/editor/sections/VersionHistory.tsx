import { t, locale, localizeMessage } from '../../i18n/index.ts'
import { useEffect, useState } from 'react'
import { Check, History } from 'lucide-react'
import type { Bot, Revision } from '../../../shared/types.ts'
import { localFetch } from '../../shared/api/api.ts'
import { changes, sectionLabels, sections } from '../editorState.ts'

export function VersionChanges({ draft, saved }: { draft: Bot; saved: Bot }) {
  const changed = changes(draft, saved)
  return (
    <details>
      <summary>
        {t('editor.history.compareDraft') + ' '}
        {changed.length ? t('editor.history.differenceCount', changed.length) : t('editor.history.allEqual')}
      </summary>
      <ul className="editor-diff">
        {sections
          .filter((section) => section !== '이력')
          .map((section) => (
            <li key={section} className="row">
              <b>{t(sectionLabels[section])}</b>
              {changed.includes(section) ? (
                <strong>{t('editor.history.changed')}</strong>
              ) : (
                <span className="row">
                  <Check size={14} />
                  {t('editor.history.unchanged')}
                </span>
              )}
            </li>
          ))}
      </ul>
    </details>
  )
}

export function VersionHistory({
  draft,
  restore,
  compared,
  compare,
}: {
  draft: Bot
  restore: (value: Bot) => void
  compared?: Revision<Bot>
  compare: (revision?: Revision<Bot>) => void
}) {
  const { id } = draft
  const [history, setHistory] = useState<Revision<Bot>[]>()
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      try {
        const response = await localFetch('/api/bots/' + encodeURIComponent(id) + '/history', {
          signal: controller.signal,
        })
        if (response.status === 404) return setHistory([])
        const data = await response.json()
        if (!response.ok || !Array.isArray(data))
          throw new Error(data.error || t('editor.history.loadFailed'))
        if (controller.signal.aborted) return
        setHistory(data)
        compare(data.find((item) => item.id === compared?.id) ?? data[0])
      } catch (err) {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : t('editor.history.loadFailed'))
      }
    }
    void load()
    return () => controller.abort()
  }, [id])

  if (error)
    return (
      <div role="alert" className="error">
        {localizeMessage(error)}
      </div>
    )
  if (!history)
    return (
      <div role="status" className="hint">
        {t('history.loading')}
      </div>
    )
  if (!history.length) return <div className="hint">{t('editor.history.emptyHint')}</div>
  return (
    <>
      <div className="hint">{t('editor.history.restoreHint')}</div>
      {history.map((revision) => {
        const { id, date, note, value } = revision
        return (
          <div className="panel editor-version" key={id}>
            <button type="button" aria-pressed={id === compared?.id} onClick={() => compare(revision)}>
              <History size={16} />
              {new Date(date).toLocaleString(locale())} · {note || value.title}
            </button>
            {id === compared?.id && (
              <div className="stack">
                <div className="row">
                  {value.cover && <img src={value.cover} alt="" loading="lazy" />}
                  <div>
                    <strong>{value.title}</strong>
                    <div className="hint">
                      {t(
                        'editor.history.contents',
                        value.characters.length,
                        value.lore.length,
                        value.images.filter((image) => !image.retired).length,
                        value.components.length,
                      )}
                    </div>
                  </div>
                </div>
                {value.description && <div>{value.description}</div>}
                {value.prompt && <div className="editor-history-text">{value.prompt}</div>}
                <VersionChanges draft={draft} saved={value} />
                <button type="button" className="secondary" onClick={() => restore(value)}>
                  <History size={16} />
                  {t('history.loadVersion')}
                </button>
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
