import { useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from 'react'
import { upload, downloadJSON } from '../shared/api/files.ts'
import { createEditorFields } from './EditorFields.tsx'
import { CharacterEditor } from './characters/CharacterEditor.tsx'
import { LoreSection, PromptSection } from './sections/RuleSections.tsx'
import { loreDependencyIssue } from '../../shared/works/lore.ts'
import { checkImportSize, checkWorkSize } from '../../shared/works/size.ts'
import { exportLoreJSON, loreIssue, parseLore } from './lore/loreFiles.ts'
import { changes, sectionLabels, type Section } from './editorState.ts'
import { displayNames } from '../shared/ui/CharacterLabel.tsx'
import { labEnabled } from '../../labs/registry.ts'
import type { Bot, Card, Revision, Settings } from '../../shared/types.ts'
import { prepareDraft, validateDraft, type SettingError } from './editorDraft.ts'
import { EditorNavigation, EditorSelector } from './EditorNavigation.tsx'
import { BasicsSection, OpeningSection } from './sections/StorySections.tsx'
import { ImagesSection, ComponentsSection } from './sections/PresentationSections.tsx'
import { VersionHistory } from './sections/VersionHistory.tsx'

export type EditorState = { dirty: boolean; busy: boolean; title: string }
export type EditorHandle = { save: () => Promise<boolean> }
type Props = {
  ref: Ref<EditorHandle>
  onState: (state: EditorState) => void
  initialCast?: boolean
  deleted?: boolean
  bot: Bot & { updated?: number }
  settings: Settings
  onSave: (bot: Bot, baseUpdated: number | null) => Promise<Card>
}

type Selection = { id: string; query: string; page: number; gallery: boolean }
const emptySelection: Selection = {
  id: '',
  query: '',
  page: 0,
  gallery: false,
}

export function BotEditor({ ref, bot, initialCast, settings, onSave, onState, deleted }: Props) {
  const [saved, setSaved] = useState(bot)
  const [draft, setDraft] = useState(bot)
  const dirty = useMemo(() => changes(draft, saved).length > 0, [draft, saved])
  const [tab, setTab] = useState<Section>(initialCast ? '등장인물' : '기본 정보')
  const [selections, setSelections] = useState<Partial<Record<Section, Selection>>>({})
  const [compared, compare] = useState<Revision<Bot>>()
  const [saveCount, advance] = useState(0)
  const activeTab = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const scroll = useRef<Partial<Record<Section, number>>>({})
  const selection = selections[tab] ?? emptySelection
  const selected = selection.id
  function updateSelection(patch: Partial<Selection>) {
    setSelections((previous) => ({
      ...previous,
      [tab]: { ...emptySelection, ...previous[tab], ...patch },
    }))
  }
  const setSelected = (id: string) => updateSelection({ id })
  const [castValidation, resetCast] = useState(0)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState<string | SettingError>('')
  const generalError = deleted
    ? '다른 창에서 작품을 삭제했습니다. 이 탭을 닫기 전에 필요한 내용을 새 작품으로 옮겨 주세요.'
    : typeof error === 'string' ? error : ''
  const settingError = typeof error === 'string' ? undefined : error
  const invalidControl = useRef<HTMLInputElement>(null)
  const [notice, setNotice] = useState('')
  const [sceneId, setSceneId] = useState('')
  const openings = draft.openings ?? []
  const scene = openings.find((o) => o.id === sceneId)
  const greeting = scene?.content ?? draft.greeting
  function updateScene(patch: { title?: string; content?: string }) {
    if (scene)
      edit({
        openings: openings.map((s) => (s === scene ? { ...s, ...patch } : s)),
      })
    else if (patch.content !== undefined) edit({ greeting: patch.content })
  }
  const feedback = useRef<HTMLDivElement>(null)
  const { characters, lore, images, components } = draft
  const distinguishNamesakes = labEnabled(settings, 'namesakes')
  const castLabels = useMemo(
    () => displayNames(characters, distinguishNamesakes),
    [characters, distinguishNamesakes],
  )
  const activeImages = useMemo(() => images.filter((image) => !image.retired), [images])
  useImperativeHandle(ref, () => ({ save }))
  useLayoutEffect(() => {
    onState({ dirty, busy: !!busy, title: draft.title })
  }, [dirty, busy, draft.title, onState])
  useLayoutEffect(() => {
    if (content.current) content.current.scrollTop = scroll.current[tab] ?? 0
  }, [tab])
  useLayoutEffect(() => {
    activeTab.current?.scrollIntoView({ block: 'nearest' })
  }, [tab])
  function switchTab(next: Section) {
    setError('')
    setNotice('')
    setTab(next)
  }
  useEffect(() => {
    if (typeof error !== 'string') {
      const input = invalidControl.current
      input?.closest('details')?.setAttribute('open', '')
      input?.focus({ preventScroll: true })
      input?.scrollIntoView({ block: 'center' })
    } else if (error || notice) feedback.current?.scrollIntoView({ block: 'nearest' })
  }, [error, notice])

  function edit(patch: Partial<Bot>) {
    setDraft((previous) => ({ ...previous, ...patch }))
    setNotice('')
    setError('')
  }

  async function run(label: string, work: () => Promise<void>) {
    setError('')
    setNotice('')
    setBusy(label)
    try {
      await work()
    } catch (err) {
      setError(err instanceof Error ? err.message : '변경 사항을 처리하지 못했습니다.')
    } finally {
      setBusy('')
    }
  }

  async function save(): Promise<boolean> {
    if (busy || deleted) return false
    const issue = validateDraft(draft, activeImages)
    if (issue) {
      const { section, message, id, sceneId } = issue
      if (sceneId !== undefined) setSceneId(sceneId)
      switchTab(section)
      scroll.current[section] = 0
      if (content.current) content.current.scrollTop = 0
      if (section === '등장인물') resetCast((n) => n + 1)
      const items = section === '내부 이미지' ? activeImages : section === '로어북' ? lore : components
      const page = Math.max(0, Math.floor(items.findIndex((item) => item.id === id) / 60))
      setSelections((previous) => ({
        ...previous,
        [section]: { ...emptySelection, id, page },
      }))
      setError(message)
      return false
    }
    let success = false
    await run('저장 중…', async () => {
      // A background library refresh must not silently rebase this editor's draft.
      const body = prepareDraft(saved, draft)
      checkWorkSize({ ...body, baseUpdated: saved.updated ?? null })
      const next = await onSave(body, saved.updated ?? null)
      setSaved(next)
      setDraft(next)
      compare(undefined)
      advance((value) => value + 1)
      success = true
    })
    return success
  }

  function importLore(file: File) {
    return run('로어북 읽는 중…', async () => {
      checkImportSize('로어북', file.size)
      const imported = parseLore(await file.text())
      const combined = [...lore, ...imported]
      checkWorkSize({
        ...prepareDraft(saved, { ...draft, lore: combined }),
        baseUpdated: saved.updated ?? null,
      })
      edit({ lore: combined })
      updateSelection({ id: imported[0].id, query: '' })
      setNotice(
        `로어북 ${imported.length}개 항목을 추가했습니다. 등장인물은 자동으로 연결되지 않습니다. 저장하면 적용됩니다.`,
      )
    })
  }

  function exportLore() {
    const dependencyIssue = loreDependencyIssue(lore)
    if (dependencyIssue) return setError(dependencyIssue)
    for (const entry of lore) {
      const issue = loreIssue(entry.title, entry.keywords)
      if (issue) {
        updateSelection({ id: entry.id, query: '' })
        setError(issue)
        return
      }
    }
    downloadJSON(draft.title, 'lore', exportLoreJSON(lore))
  }

  async function uploadForCharacter(file: File) {
    setBusy('이미지 업로드 중…')
    setError('')
    setNotice('')
    try {
      return await upload(file)
    } catch (err) {
      setError(err instanceof Error ? err.message : '이미지를 업로드하지 못했습니다.')
      throw err
    } finally {
      setBusy('')
    }
  }

  function insert(markup: string) {
    const next = [greeting, markup].filter(Boolean).join('\n\n')
    if (next.length > 100000) return setError('첫 메시지는 100,000자까지 입력할 수 있습니다.')
    updateScene({ content: next })
    switchTab('첫 장면')
    setNotice('첫 메시지 끝에 추가했습니다.')
  }

  const list = {
    selected,
    select: setSelected,
    query: selection.query,
    search: (query: string) => updateSelection({ query, page: 0 }),
    page: selection.page,
    setPage: (page: number) => updateSelection({ page }),
  }
  const counts: Partial<Record<Section, number>> = {
    '첫 장면': 1 + openings.length,
    등장인물: characters.length,
    로어북: lore.length,
    '내부 이미지': activeImages.length,
    JSX: components.length,
  }
  const navigation = { tab, counts, switchTab }
  const draftProps = { draft, edit }
  const { portrait, textEditor, imagePicker } = createEditorFields({ ...draftProps, tab, run })
  const ruleProps = { ...draftProps, textEditor, invalidControl, settingError }
  const presentationProps = { ...draftProps, list, insert, sceneTitle: scene?.title }
  return (
    <fieldset className="bot-editor" disabled={!!busy} aria-busy={!!busy}>
      <div className="editor-grid">
        <EditorNavigation {...navigation} activeTab={activeTab} />
        <EditorSelector {...navigation} />
        <div
          className="editor-content"
          key={tab}
          ref={content}
          onScroll={(e) => {
            if (e.currentTarget.offsetParent) scroll.current[tab] = e.currentTarget.scrollTop
          }}
        >
          <div className="stack editor-form">
            <h2>{sectionLabels[tab]}</h2>
            {(generalError || notice) && (
              <div
                ref={feedback}
                className={generalError ? 'error' : 'hint'}
                role={generalError ? 'alert' : 'status'}
              >
                {generalError || notice}
                {!deleted && generalError && saved.updated !== undefined && dirty && (
                  <a className="lore-link" href={'#edit/' + saved.id} target="_blank" rel="noopener noreferrer">
                    새 탭에서 저장본 보기
                  </a>
                )}
                {tab === '로어북' && selected && (
                  <button
                    type="button"
                    className="lore-link"
                    onClick={() =>
                      document.getElementById('lore-' + selected)?.scrollIntoView({ block: 'start' })
                    }
                  >
                    펼친 로어로 이동
                  </button>
                )}
              </div>
            )}
            {tab === '기본 정보' && <BasicsSection {...draftProps} portrait={portrait} />}
            {tab === '프롬프트' && <PromptSection {...ruleProps} settings={settings} />}
            {tab === '로어북' && (
              <LoreSection
                {...ruleProps}
                list={list}
                castLabels={castLabels}
                userName={settings.userName}
                importLore={importLore}
                exportLore={exportLore}
              />
            )}
            {tab === '첫 장면' && (
              <OpeningSection
                {...draftProps}
                scene={scene}
                setSceneId={setSceneId}
                updateScene={updateScene}
                textEditor={textEditor}
              />
            )}
            {tab === '등장인물' && (
              <CharacterEditor
                key={castValidation}
                {...list}
                gallery={selection.gallery}
                showGallery={(gallery) => updateSelection({ gallery })}
                bot={draft}
                labels={castLabels}
                userName={settings.userName}
                change={edit}
                insert={insert}
                upload={uploadForCharacter}
                run={run}
                notify={setNotice}
              />
            )}
            {tab === '내부 이미지' && (
              <ImagesSection
                {...presentationProps}
                activeImages={activeImages}
                castLabels={castLabels}
                imagePicker={imagePicker}
              />
            )}
            {tab === 'JSX' && <ComponentsSection {...presentationProps} textEditor={textEditor} />}
            {tab === '이력' && (
              <VersionHistory
                key={saveCount}
                draft={draft}
                compare={compare}
                compared={compared}
                restore={(version) => {
                  if (dirty && !confirm('저장하지 않은 편집 내용을 이 버전으로 덮어쓸까요?')) return
                  setDraft({ ...version, id: bot.id, sourceId: bot.sourceId })
                  setSelections({})
                  scroll.current = {}
                  setSceneId('')
                  switchTab('기본 정보')
                  setNotice('이전 버전을 불러왔습니다. 저장하면 이 버전으로 복원됩니다.')
                }}
              />
            )}
          </div>
        </div>
      </div>
    </fieldset>
  )
}
