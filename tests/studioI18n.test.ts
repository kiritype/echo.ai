import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { blank } from '../src/shared/works.ts'

test('switching languages keeps editor keys, saved story data and original Vault text', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
  const { prepareDraft, validateDraft } = await vite.ssrLoadModule('/src/editor/editorDraft.ts')
  const { createEditorFields } = await vite.ssrLoadModule('/src/editor/EditorFields.tsx')
  const { EditorSelector } = await vite.ssrLoadModule('/src/editor/EditorNavigation.tsx')
  const { BasicsSection, OpeningSection } = await vite.ssrLoadModule('/src/editor/sections/StorySections.tsx')
  const { PromptSection } = await vite.ssrLoadModule('/src/editor/sections/RuleSections.tsx')
  const { PersonaSelect } = await vite.ssrLoadModule('/src/vault/personas/PersonaSelect.tsx')
  const { NoteSelect } = await vite.ssrLoadModule('/src/vault/notes/NoteSelect.tsx')
  const { CopySize } = await vite.ssrLoadModule('/src/vault/VaultCopies.tsx')

  // These user values are also translation keys. The prompt contains both kinds of placeholders.
  const draft = {
    ...blank(),
    title: '로어북',
    description: '보관함',
    greeting: '첫 메시지',
    prompt: '{{user}}와 {{char}} · {0}',
  }
  const persona = { id: 'p', kind: 'persona', userName: '취소', title: '페르소나', content: '첫 장면' }
  const note = { id: 'n', kind: 'note', title: '이미지', content: '이름 없음' }
  const folders = [{ id: 'f', kind: 'note', name: '저장' }]
  const vault = { items: [persona, note], primaryId: persona.id, folders }
  const snapshot = structuredClone({ draft, vault })
  const original = JSON.stringify(prepareDraft(draft, draft))
  const estimates = new Set<string>()
  for (const [lang, lore, scene, choose] of [
    ['ko', '로어북', '편집할 장면', '사용할 페르소나'],
    ['en', 'Lorebook', 'Scene to edit', 'Persona to use'],
    ['ja', 'ロアブック', '編集するシーン', '使用するペルソナ'],
    ['ko', '로어북', '편집할 장면', '사용할 페르소나'],
  ]) {
    setPreference(lang)
    const selector = renderToStaticMarkup(createElement(EditorSelector, { tab: '로어북', counts: {} }))
    assert.ok(selector.includes('value="로어북" selected="">' + lore + '</option>'))
    const fields = createEditorFields({ draft, tab: '첫 장면' })
    const basics = renderToStaticMarkup(createElement(BasicsSection, { draft, ...fields }))
    assert.ok(basics.includes('value="로어북"'))
    assert.ok(basics.includes('>보관함</textarea>'))
    const opening = renderToStaticMarkup(createElement(OpeningSection, { draft, ...fields }))
    assert.ok(opening.includes('aria-label="' + scene + '"'))
    assert.ok(opening.includes('id="editor-첫-메시지"'))
    assert.ok(opening.includes('>첫 메시지</textarea>'))
    const prompt = renderToStaticMarkup(createElement(PromptSection, { draft, settings: {}, ...fields }))
    assert.ok(prompt.includes('>' + draft.prompt + '</textarea>'))
    const invalid = validateDraft({ ...draft, title: '' }, [])
    assert.equal(invalid.section, '기본 정보')
    if (lang !== 'ko') assert.doesNotMatch(invalid.message, /[가-힣]/)
    const personas = renderToStaticMarkup(createElement(PersonaSelect, { vault, item: persona }))
    assert.ok(personas.includes('aria-label="' + choose + '"'))
    assert.ok(personas.includes('취소 · 페르소나'))
    const notes = renderToStaticMarkup(createElement(NoteSelect, { vault, ids: [note.id] }))
    assert.ok(notes.includes('>이미지</span>'))
    assert.ok(notes.includes('>저장</option>'))
    const profile = { userName: persona.userName, persona: persona.content }
    const size = renderToStaticMarkup(createElement(CopySize, { profile, notes: [note] }))
    assert.match(size, /\d+/)
    estimates.add(size.match(/\d+/)![0])
    assert.equal(JSON.stringify(prepareDraft(draft, draft)), original)
    assert.deepEqual({ draft, vault }, snapshot)
  }
  assert.equal(estimates.size, 1)
})
