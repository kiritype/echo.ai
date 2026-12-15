import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Bot } from '../shared.ts'
import { changes, keywordHits, previewSize, sections, type Section } from '../src/editorState.ts'

const sample: Bot = {
  id: 'work',
  title: '거리의 악사',
  description: '광장의 연주회',
  prompt: '{{CHAR}}와 {{user}}가 함께 연주한다.',
  cover: '',
  tags: ['일상'],
  characters: [
    { id: 'a', name: '지윤', description: '휴일', avatar: '', enabled: false },
    {
      id: 'b',
      name: '서하',
      description: '{{user}}의 친구',
      avatar: '',
      always: false,
      keywords: ['피아노'],
      scanTurns: 2,
    },
  ],
  greeting: '',
  lore: [
    {
      id: 'song',
      title: '연주회',
      keywords: [],
      enabled: true,
      always: true,
      content: '{{char}}의 독주회',
    },
  ],
  images: [{ id: 'photo', name: '악보', url: '/art/music.webp', characterId: 'b' }],
  components: [{ id: 'card', name: 'Card', description: '일정', code: '<div />' }],
}

test('editor width follows the window until resized and constrains a preference without rewriting it', () => {
  assert.equal(previewSize(1280, 1096, null).width, 448)
  const preference = 616
  assert.equal(previewSize(820, 820, preference).width, 420)
  assert.equal(previewSize(1280, 1096, preference).width, preference)
  assert.equal(previewSize(1024, 840, 10).width, 280)
  assert.equal(previewSize(1920, 1736, 2000).width, 680)
})

test('history marks the affected sections only and reverting a draft clears all differences', () => {
  const next = structuredClone(sample)
  assert.deepEqual(changes(next, sample), [])
  assert.deepEqual(changes({ ...sample, loreIncludeOpening: false }, sample), ['프롬프트'])
  assert.deepEqual(changes({ ...sample, preferLongerNames: true }, sample), ['프롬프트'])
  assert.deepEqual(changes({ ...sample, stateWidget: { name: 'Card', keywordProps: ['code'] } }, sample), [
    '프롬프트',
  ])
  assert.deepEqual(changes({ ...sample, roomDefaults: { loreBudget: 6000, summaryGuide: '' } }, sample), [
    '프롬프트',
  ])
  next.openings = []
  const { name, ...metadata } = next.images[0]
  next.images[0] = { name, description: undefined, ...metadata }
  assert.deepEqual(changes(next, sample), [])
  assert.deepEqual(changes(sample, next), [])
  next.characters.reverse()
  next.images[0].characterId = 'a'
  next.components[0].code = '<p />'
  assert.deepEqual(changes(next, sample), ['등장인물', '내부 이미지', 'JSX'])
  assert.deepEqual(
    changes(
      {
        ...next,
        characters: sample.characters,
        images: sample.images,
        components: sample.components,
      },
      sample,
    ),
    [],
  )
  assert.deepEqual(
    changes(
      {
        ...sample,
        openings: [{ id: 'next', title: '새 장면', content: '다음 날' }],
      },
      sample,
    ),
    ['첫 장면'],
  )
})

test('lore test respects Korean particles, normalized whitespace and Latin word boundaries', () => {
  const keywords = ['피아노', 'New    York', 'cat', '']
  assert.deepEqual(keywordHits('피아노를 배우는 New\nyork education', keywords), keywords.slice(0, 2))
  assert.deepEqual(keywordHits('ＣＡＴ! Cat_1', keywords), ['cat'])
  assert.deepEqual(keywordHits('news york cats', keywords), [])
})

test('all editor sections preview the unsaved work with a read-only user identity and no model call', async (t) => {
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { EditorPreview } = await vite.ssrLoadModule('/src/EditorPreview.tsx')
  const { BotEditor } = await vite.ssrLoadModule('/src/BotEditor.tsx')
  const draft = { ...sample, title: '새 제목' }
  const preview = (tab: Section, changes: Partial<Bot> = {}, sceneId = '') =>
    renderToStaticMarkup(
      createElement(EditorPreview, {
        draft: { ...draft, ...changes },
        tab,
        sceneId,
        user: '연우',
        selected: 'b',
        revision: { id: 1, date: 1, value: sample, note: '처음' },
      }),
    )
  for (const section of sections) assert.match(preview(section), /role="separator"/)
  assert.match(preview('기본 정보'), /새 제목/)
  assert.match(preview('등장인물'), /연우의 친구/)
  assert.match(preview('프롬프트'), /서하와 연우가 함께 연주한다/)
  assert.match(preview('첫 장면'), /첫 메시지가 없으면/)
  const scene = {
    id: 'evening',
    title: '저녁 연주회',
    content: '{{user}}가 악보를 펼쳤다.',
  }
  const opening = preview('첫 장면', { openings: [scene] }, scene.id)
  assert.match(opening, /저녁 연주회/)
  assert.match(opening, /echo-rich-markup/)
  assert.match(preview('내부 이미지'), /asset:악보/)
  assert.match(preview('로어북'), /서하의 독주회/)
  assert.match(preview('JSX'), /미리보기 호출/)
  const incomplete = { ...draft.components[0], name: 'constructor' }
  assert.match(preview('JSX', { components: [incomplete] }), /호출 이름을 입력하세요/)
  assert.match(preview('이력'), /현재 초안과 다른 항목 1개/)
  const html = renderToStaticMarkup(
    createElement(BotEditor, {
      bot: draft,
      settings: { userName: '연우' },
      initialCast: true,
    }),
  )
  assert.match(html, /등장인물 추가/)
  assert.match(html, /등장인물 정보/)
  assert.doesNotMatch(html, /<dialog/)
})
