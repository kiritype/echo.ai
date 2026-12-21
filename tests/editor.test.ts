import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Bot } from '../shared/types.ts'
import { changes, keywordHits } from '../src/editor/editorState.ts'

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

test('history marks the affected sections only and reverting a draft clears all differences', () => {
  const next = structuredClone(sample)
  assert.deepEqual(changes(next, sample), [])
  assert.deepEqual(changes({ ...sample, loreIncludeOpening: false }, sample), ['로어북'])
  assert.deepEqual(changes({ ...sample, preferLongerNames: true }, sample), ['로어북'])
  assert.deepEqual(changes({ ...sample, stateWidget: { name: 'Card', keywordProps: ['code'] } }, sample), [
    '로어북',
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

test('the editor uses the whole workspace and keeps draft checks inside the relevant sections', async (t) => {
  const { createServer } = await import('vite')
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { BotEditor } = await vite.ssrLoadModule('/src/editor/BotEditor.tsx')
  const { LoreSection } = await vite.ssrLoadModule('/src/editor/sections/RuleSections.tsx')
  const { KeywordResult } = await vite.ssrLoadModule('/src/editor/lore/KeywordResult.tsx')
  const { ComponentsSection } = await vite.ssrLoadModule('/src/editor/sections/PresentationSections.tsx')
  const { VersionChanges } = await vite.ssrLoadModule('/src/editor/sections/VersionHistory.tsx')
  const { createEditorFields } = await vite.ssrLoadModule('/src/editor/EditorFields.tsx')
  const draft = { ...sample, title: '새 제목' }
  const list = { selected: 'song', query: '', page: 0 }
  const lore = renderToStaticMarkup(
    createElement(LoreSection, {
      draft,
      list,
      castLabels: new Map(),
      userName: '연우',
      textEditor: createEditorFields({ draft, tab: '로어북' }).textEditor,
    }),
  )
  assert.match(lore, /id="editor-설정-내용"/)
  assert.match(lore, /<summary>키워드 확인<\/summary>/)
  assert.doesNotMatch(lore, /시험 문장|서하의 독주회/)
  const entry = { ...sample.lore[0], always: false, keywords: ['{{user}}'] }
  const check = (sentence: string) =>
    renderToStaticMarkup(
      createElement(KeywordResult, { draft: { ...draft, lore: [entry] }, entry, userName: '연우', sentence }),
    )
  assert.match(check('연우가 왔다.'), /일치 · 연우.*새 제목의 독주회/)
  assert.match(check('{{USER}}가 왔다.'), /일치 · 연우.*새 제목의 독주회/)
  assert.match(check('안녕'), /일치하는 키워드 없음/)
  const jsx = renderToStaticMarkup(
    createElement(ComponentsSection, {
      draft,
      list: { ...list, selected: 'card' },
      textEditor: createEditorFields({ draft, tab: 'JSX' }).textEditor,
    }),
  )
  assert.match(jsx, /id="editor-JSX-코드"/)
  assert.match(jsx, /<summary>컴포넌트 시험<\/summary>/)
  assert.doesNotMatch(jsx, /미리보기 호출|<iframe/)
  const compared = renderToStaticMarkup(
    createElement(VersionChanges, { draft: { ...draft, preferLongerNames: true }, saved: sample }),
  )
  assert.match(compared, /현재 초안과 비교 · 다른 항목 2개/)
  assert.match(compared, /<b>로어북<\/b><strong>변경됨/)
  assert.match(compared, /<b>작품 프롬프트<\/b><span/)
  assert.match(compared, /<b>작품 이미지<\/b>/)
  assert.match(compared, /<b>JSX 컴포넌트<\/b>/)
  const html = renderToStaticMarkup(
    createElement(BotEditor, {
      bot: draft,
      settings: { userName: '연우' },
      initialCast: true,
    }),
  )
  assert.match(html, /등장인물 추가/)
  assert.match(html, /id="cast-profile"/)
  assert.doesNotMatch(html, /<dialog|미리보기|editor-preview|role="separator"|등장인물 정보/)
  const groups = [
    ['작품 구성', ['기본 정보', '등장인물', '첫 장면']],
    ['대화 규칙', ['작품 프롬프트', '로어북']],
    ['연출', ['작품 이미지', 'JSX 컴포넌트']],
    ['관리', ['변경 이력']],
  ]
  const rail = html.match(/<nav class="editor-nav".*?<\/nav>/s)![0]
  const compact = html.match(/<select aria-label="편집 항목".*?<\/select>/s)![0]
  assert.deepEqual(
    Array.from(rail.matchAll(/<h3>(.*?)<\/h3>(.*?)<\/div>/gs), ([, title, content]) => [
      title,
      Array.from(content.matchAll(/<\/svg>([^<]+)/g), ([, label]) => label),
    ]),
    groups,
  )
  assert.deepEqual(
    Array.from(compact.matchAll(/<optgroup label="(.*?)">(.*?)<\/optgroup>/gs), ([, title, options]) => [
      title,
      Array.from(options.matchAll(/<option [^>]*>(.*?)<\/option>/g), ([, label]) => label.split(' · ')[0]),
    ]),
    groups,
  )
  assert.match(rail, /<button[^>]*aria-pressed="true"><svg[^>]*lucide-users[^>]*>.*?<\/svg>등장인물<span>2/)
  assert.match(compact, /<option value="등장인물" selected="">등장인물 · 2/)
})
