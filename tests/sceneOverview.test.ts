import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { Turn } from '../shared/types.ts'
import { widgetInputs } from '../shared/widgets/widgetParser.ts'
import { sceneStatus } from '../src/chat/session/sceneStatus.ts'

const components = ['Status', 'Card', 'Notice'].map((name) => ({
  id: name,
  name,
  description: '',
  code: 'not executable',
}))
const answer = (content: string): Turn => ({ role: 'assistant', content })
const user = (content = '다음'): Turn => ({ role: 'user', content })
const scene = (messages: Turn[], name = 'Status') => sceneStatus(messages, components, name, widgetInputs)

test('scene status uses a saved assistant call and the real turn, including after a branch', () => {
  const opening = answer('<Status place="대합실" />')
  const stop = answer(`열차에서 내렸다.

~~~jsx
<Status place="첫 번째" />
<Notice />
<Status data='{"turn":99,"location":"광장","goal":"표를 살펴본다.","time":"00:17"}' />
~~~`)
  const messages = [opening, user(), stop, user(), answer('눈이 내린다.')]
  assert.deepEqual(scene(messages), {
    place: '광장',
    goal: '표를 살펴본다.',
    time: '00:17',
    date: undefined,
    index: 2,
    turn: 1,
  })
  assert.equal(scene(messages.slice(0, 1))?.turn, 0)
  assert.equal(scene([user(), stop])?.turn, 1)
  assert.equal(scene([user(), stop])?.index, 1)
  assert.equal(scene([opening, user(), answer('<Card location="다른 장소" />')], 'Card')?.place, '다른 장소')
})

test('non-JSX examples, malformed calls, dynamic expressions and user text never replace saved state', () => {
  const messages = [
    answer('<Status place="역" />'),
    user('<Status location="사용자" />'),
    answer('~~~text\n<Status place="예시" />\n~~~'),
    user(),
    answer('<Status place={danger()} />'),
    user(),
    answer('<Status data={broken />'),
  ]
  assert.equal(scene(messages)?.place, '역')
  assert.equal(scene(messages.slice(1)), undefined)
  assert.equal(scene([answer('<Sample />')], 'Sample'), undefined)
  assert.equal(scene([answer('<Status />')])?.index, 0)
  assert.equal(scene([answer('<Status data={{location:["가", "나"]}} />')])?.place, undefined)
})

test('scene panel keeps saved memory separate from local excerpts and does not execute markup', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { SceneOverview, SceneStrip } = await vite.ssrLoadModule('/src/chat/session/SceneOverview.tsx')
  const props = {
    room: {
      messages: [user(), answer('도착했다.')],
      chunks: [{ turn: 1, summary: '<script>test</script>', source: 'local' }],
      memory: {
        summary: '첫차를 기다렸다.',
        facts: [{ content: '안내' }, { pending: true }, { validUntil: 1 }],
      },
      lastAnswerLore: { count: 2, linked: 1, excluded: 3 },
      prefs: { userName: '여행자' },
    },
    bot: { cover: 'https://example.invalid/a.webp', title: '기차역', components },
    locked: true,
    showReceipt: () => {},
  }
  const html = renderToStaticMarkup(createElement(SceneOverview, props))
  assert.match(html, /1턴 대화 발췌/)
  assert.match(html, /&lt;script&gt;/)
  assert.match(html, /첫차를 기다렸다/)
  assert.match(html, /장기 기억 1개/)
  assert.match(html, /참고한 로어 2개 · 인물 연결 1개/)
  assert.doesNotMatch(html, /<iframe|<script|example.invalid/)
  props.bot.cover = '/uploads/scene.avif'
  assert.match(renderToStaticMarkup(createElement(SceneOverview, props)), /src="\/uploads\/scene\.avif"/)
  const strip = renderToStaticMarkup(createElement(SceneStrip, props))
  assert.match(strip, /현재 장면/)
  assert.match(strip, /1턴/)
  assert.doesNotMatch(strip, /첫차|기억/)
})
