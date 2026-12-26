import { t } from '../../i18n/index.ts'
import { useLayoutEffect, useRef } from 'react'
import { sourceUrl, type SearchAttribution } from '../../../shared/models/searchChat.ts'
import { suggestionFragment } from './searchSuggestions.ts'
import './search-chat-sources.css'

function GoogleSuggestions({ html }: { html: string }) {
  const host = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = host.current!
    const root = el.shadowRoot ?? el.attachShadow({ mode: 'open' })
    root.replaceChildren()
    const content = suggestionFragment(html)
    if (content) root.append(content)
  }, [html])
  return (
    <div
      className="search-chat-suggestions"
      ref={host}
      role="group"
      aria-label={t('chat.googleSuggestions')}
    />
  )
}

export function SearchChatSources({ data }: { data: SearchAttribution }) {
  const sources = data.sources.flatMap(({ uri, title }) => {
    const href = sourceUrl(uri)
    return href ? [{ href, title: title.trim() || new URL(href).hostname }] : []
  })
  return (
    <>
      {data.suggestions && <GoogleSuggestions html={data.suggestions} />}
      {sources.length > 0 && (
        <details className="search-chat-sources">
          <summary>{t('chat.sourceCount', sources.length)}</summary>
          <ol>
            {sources.map(({ href, title }) => (
              <li key={href}>
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {title}
                </a>
              </li>
            ))}
          </ol>
        </details>
      )}
    </>
  )
}
