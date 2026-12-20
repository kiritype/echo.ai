import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'

test('grounding stays with the saved assistant answer, apart from suggestions and drafts', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { MessageList } = await vite.ssrLoadModule('/src/chat/messages/MessageList.tsx')
  const messages = ['assistant', 'user', 'assistant', 'user', 'assistant'].map((role) => ({
    role,
    content: '본문',
  }))
  const source = { uri: 'https://example.org/source', title: '출처 <제목>' }
  const data = {
    suggestions: '<div><script>unexpected()</script><a href="https://example.org/chip">검색</a></div>',
    sources: [
      source,
      { uri: 'http://example.org/insecure', title: '비보안' },
      { uri: 'https://user:secret@example.org/', title: '인증' },
      { uri: 'javascript:void(0)', title: '잘못된 링크' },
    ],
  }
  const room = {
    messages,
    prefs: {},
    messageIds: ['opening', 'one', 'first', 'two', 'last'],
    searchAttributions: {
      opening: data,
      first: { sources: [{ uri: 'https://example.org/first', title: '첫 출처' }] },
      last: data,
    },
  }
  function render(progress = {}, actions = {}) {
    const html = renderToStaticMarkup(
      createElement(MessageList, {
        room,
        bot: { components: [], images: [] },
        progress: { rendered: messages, ...progress },
        highlight: {},
        retryInput: {},
        onceIds: [],
        actions,
      }),
    )
    return html.split('</article>')
  }
  const turns = render()
  for (const index of [0, 1, 3]) assert.doesNotMatch(turns[index], /search-chat-/)
  assert.match(turns[2], /첫 출처/)
  assert.doesNotMatch(turns[2], /search-chat-suggestions/)
  assert.match(
    turns[4],
    /class="search-chat-suggestions".*<details class="search-chat-sources"><summary>출처 1/,
  )
  assert.match(turns[4], /href="https:\/\/example.org\/source" target="_blank" rel="noopener noreferrer"/)
  assert.match(turns[4], /출처 &lt;제목&gt;/)
  assert.doesNotMatch(turns[4], /<script|unexpected|javascript:|secret|insecure|\/chip/)
  const retry = render({ generating: true, job: { kind: 'retry' } })
  assert.match(retry[2], /첫 출처/)
  assert.doesNotMatch(retry[4], /search-chat-/)
  assert.doesNotMatch(render({}, { editing: { pos: 4, content: '수정 중' } })[4], /search-chat-/)
})
