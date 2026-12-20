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
        현재 초안과 비교 · {changed.length ? '다른 항목 ' + changed.length + '개' : '모두 동일'}
      </summary>
      <ul className="editor-diff">
        {sections
          .filter((section) => section !== '이력')
          .map((section) => (
            <li key={section} className="row">
              <b>{sectionLabels[section]}</b>
              {changed.includes(section) ? (
                <strong>변경됨</strong>
              ) : (
                <span className="row">
                  <Check size={14} />
                  동일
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
          throw new Error(data.error || '저장 이력을 불러오지 못했습니다.')
        if (controller.signal.aborted) return
        setHistory(data)
        compare(data.find((item) => item.id === compared?.id) ?? data[0])
      } catch (err) {
        if (!controller.signal.aborted)
          setError(err instanceof Error ? err.message : '저장 이력을 불러오지 못했습니다.')
      }
    }
    void load()
    return () => controller.abort()
  }, [id])

  if (error)
    return (
      <div role="alert" className="error">
        {error}
      </div>
    )
  if (!history)
    return (
      <div role="status" className="hint">
        이력을 불러오는 중…
      </div>
    )
  if (!history.length)
    return <div className="hint">변경 사항을 저장하면 이곳에서 이전 버전을 불러올 수 있습니다.</div>
  return (
    <>
      <div className="hint">
        이전 버전을 불러오면 편집 중인 내용을 덮어씁니다. 저장을 눌러야 변경 사항이 적용됩니다.
      </div>
      {history.map((revision) => {
        const { id, date, note, value } = revision
        return (
          <div className="panel editor-version" key={id}>
            <button type="button" aria-pressed={id === compared?.id} onClick={() => compare(revision)}>
              <History size={16} />
              {new Date(date).toLocaleString('ko-KR')} · {note || value.title}
            </button>
            {id === compared?.id && (
              <div className="stack">
                <div className="row">
                  {value.cover && <img src={value.cover} alt="" loading="lazy" />}
                  <div>
                    <strong>{value.title}</strong>
                    <div className="hint">
                      등장인물 {value.characters.length} · 로어북 {value.lore.length} · 이미지{' '}
                      {value.images.filter((image) => !image.retired).length} · JSX {value.components.length}
                    </div>
                  </div>
                </div>
                {value.description && <div>{value.description}</div>}
                {value.prompt && <div className="editor-history-text">{value.prompt}</div>}
                <VersionChanges draft={draft} saved={value} />
                <button type="button" className="secondary" onClick={() => restore(value)}>
                  <History size={16} />이 버전 불러오기
                </button>
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
