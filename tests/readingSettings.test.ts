import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { compose, recordingContext } from '../server/chat/context.ts'
import { createEmbeddings } from '../server/embeddings/embeddings.ts'
import { prefsSchema } from '../server/storage/schema.ts'
import { seeds } from '../server/storage/seeds.ts'
import { Store } from '../server/storage/store.ts'
import { readingColor, readingStyle } from '../shared/chat/reading.ts'
import { sessionDraft } from '../src/chat/session/sessionDraft.ts'

test('message image visibility survives reopening without changing prompts, replies or external permissions', async (t) => {
  const db = new Store(':memory:')
  const engine = createEmbeddings()
  t.after(() => {
    engine.clear()
    db.db.close()
  })
  const bot = { ...seeds[0], prompt: '장면마다 ![](https://example.invalid/scene.webp)를 넣습니다.' }
  db.saveBot(bot)
  const first = db.start(bot)
  const second = db.start(bot)
  db.replaceAfter(first.id, first.count, [
    { role: 'user', content: '도착했다. {{img::gate}}' },
    { role: 'assistant', content: '항구다. ![](https://example.invalid/scene.webp)' },
  ])
  const room = db.room(first.id)
  const request = (r: typeof room) =>
    compose(engine, bot, r, db.settings, [...r.messages, { role: 'user', content: '계속' }], new Map())
  const before = await request(room)
  assert.match(JSON.stringify(before.messages), /scene\.webp/)
  const off = sessionDraft(room, undefined, { showMessageImages: false })
  assert.ok(off)
  assert.equal(sessionDraft(room, off, { showMessageImages: true }), undefined)
  db.savePrefs(room, room.title, prefsSchema.parse(off.prefs))
  const hidden = db.room(first.id)
  assert.equal(hidden.prefs.showMessageImages, false)
  assert.equal(hidden.prefs.externalImages, room.prefs.externalImages)
  assert.deepEqual(hidden.messages, room.messages)
  assert.deepEqual(await request(hidden), before)
  assert.deepEqual(recordingContext(bot, hidden, db.settings), recordingContext(bot, room, db.settings))
  assert.deepEqual(db.room(second.id).prefs, second.prefs)
  const restored = sessionDraft({ ...hidden, prefs: { ...hidden.prefs, externalImages: false } }, undefined, {
    showMessageImages: true,
  })
  assert.equal(restored?.prefs.externalImages, false)
})

test('reading defaults follow the theme and preserve unhighlighted rooms', () => {
  const defaults = { dialogue: true }
  const style = readingStyle(defaults)
  assert.equal(style['--reading-text'], 'var(--text)')
  assert.match(style['--reading-font'], /Pretendard/)
  assert.equal(style['--reading-paragraph'], '1.2em')
  assert.equal(readingColor(defaults, 'dialogue', true), '#DFB18D')
  assert.equal(readingColor(defaults, 'thought', true), '#83D1F2')
  for (const key of ['dialogue', 'thought'] as const) {
    assert.notEqual(readingColor(defaults, key, true), readingColor(defaults, key, false))
    assert.equal(readingColor({ dialogue: false }, key), 'var(--text)')
    assert.equal(readingColor({ dialogue: false, textColors: { text: '#123456' } }, key), '#123456')
  }
})

test('the reading tab exposes independent color pickers and previews the room draft', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { ReadingSettings } = await vite.ssrLoadModule('/src/chat/session/ReadingSettings.tsx')
  const render = (custom: boolean) => {
    const prefs = custom
      ? {
          dialogue: true,
          showMessageImages: false,
          fontSize: 24,
          lineHeight: 1.4,
          fontFamily: 'serif',
          paragraphSpacing: 2,
          textColors: {
            text: '#123456',
            dialogue: '#FEDCBA',
            thought: '#0099AA',
          },
        }
      : { dialogue: false, fontSize: 15, lineHeight: 1.95 }
    return renderToStaticMarkup(createElement(ReadingSettings, { prefs }))
  }
  const old = render(false)
  assert.match(old, /role="switch" aria-label="대화 본문 이미지 표시" checked/)
  assert.equal(old.match(/type="color"/g)?.length, 3)
  assert.doesNotMatch(old, /role="switch" aria-label="대사 강조"/)
  assert.match(old, /aria-label="색상 초기화"/)
  assert.match(old, /aria-label="미리보기"/)
  assert.match(old, /--reading-dialogue:var\(--text\)/)
  assert.match(old, /--reading-thought:var\(--text\)/)
  const current = render(true)
  assert.match(current, /role="switch" aria-label="대화 본문 이미지 표시"\s*\/>/)
  for (const field of ['기본 텍스트', '대사 강조', '속마음']) {
    assert.ok(current.includes('aria-label="' + field + ' 색상"'))
    assert.ok(current.includes('aria-label="' + field + ' 색상 초기화"'))
  }
  assert.match(current, /--reading-text:#123456;--reading-dialogue:#FEDCBA;--reading-thought:#0099AA/)
  assert.match(current, /--reading-font:[^"]*serif;--reading-paragraph:2em/)
  assert.match(current, /font-size:24px;line-height:1.4/)
  assert.match(current, /aria-label="글자 크기 늘리기" disabled/)
  assert.match(current, /aria-label="줄 간격 줄이기" disabled/)
  assert.match(current, /aria-label="문단 간격 늘리기" disabled/)
})
