import { localizeMessage, t, providerName } from '../../i18n/index.ts'
import { useLayoutEffect, useMemo, useState } from 'react'
import { Plus, Sparkles } from 'lucide-react'
import {
  completedTurns,
  currentFact,
  factKey,
  memoryInterval,
  type Bot,
  type Memory,
  type MemorySnapshot,
  type Room,
  type Settings,
} from '../../../shared/types.ts'
import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import { renderNames } from '../../../shared/chat/names.ts'
import { labEnabled } from '../../../labs/registry.ts'
import { intervalLabel, pendingTurns } from './memorySchedule.ts'
import { relationPair, sameEndpoint } from '../../../shared/characters/characterNames.ts'
import { workTitleParticipant } from '../../../shared/characters/people.ts'
import { sameValue } from '../../../shared/sameValue.ts'
import { mergeMemory } from '../roomDraft.ts'
import { factLabel, incompleteKey } from './facts.ts'
import { MemoryFacts } from './MemoryFacts.tsx'
import { MemoryHistory } from './MemoryHistory.tsx'
import { RelationEditor } from './RelationEditor.tsx'
import { RelationHistory } from './RelationHistory.tsx'
import { cleanRelation, relationPeople } from './relationPeople.ts'

type MemoryDraft = { base: MemorySnapshot; value: MemorySnapshot; restore: boolean }
type Props = {
  room: Room
  locked?: boolean
  generating?: boolean
  relationsOnly?: boolean
  onSearch?: () => void
  bot: Bot
  settings: Settings
  onSave: (snapshot: MemorySnapshot, restore?: boolean) => Promise<void>
  onSummarize: () => Promise<void>
  updateIssue?: string
  onClose: () => void
  onCancel?: () => void
  onState?: (state: 'clean' | 'dirty' | 'busy') => void
}
const tabs = ['common.summary', 'memory.longTerm', 'history.title'] as const
const relationTabs = ['relationship.current', 'relationship.changeHistory'] as const
type Tab = (typeof tabs)[number] | (typeof relationTabs)[number]

export function MemoryPanel({
  room,
  bot,
  settings,
  relationsOnly,
  onSearch,
  locked,
  generating,
  onSave,
  onSummarize,
  updateIssue,
  onClose,
  onCancel,
  onState,
}: Props) {
  const [tab, setTab] = useState<Tab>(relationsOnly ? 'relationship.current' : 'common.summary')
  const [draft, setDraft] = useState<MemoryDraft>()
  const [editing, setEditing] = useState('')
  const [busy, setBusy] = useState<'save' | 'summary'>()
  const state = busy ? 'busy' : draft ? 'dirty' : 'clean'
  useLayoutEffect(() => {
    onState?.(state)
    return () => onState?.('clean')
  }, [state, onState])
  const [error, setError] = useState('')
  const [notice, setNotice] = useState<'summary' | 'restored'>()
  const merged = useMemo(
    () => draft && mergeMemory(draft.base, draft.value, room, draft.restore),
    [draft, room],
  )
  const stale = !!merged?.conflict
  const userName = room.prefs.userName || settings.userName
  const { memory, processed } = merged ?? room
  const { facts, relations } = memory
  const turn = completedTurns(room.messages)
  const latest = room.chunks?.at(-1)
  const suggestions = facts.filter((fact) => fact.pending).length
  const model = activeModel(settings, 'memory')
  const modelName = model.model
  const pending = pendingTurns(room, processed)
  const interval = memoryInterval(room.prefs, settings)
  const source =
    room.prefs.memoryInterval === undefined ? t('navigation.settings') : t('memory.roomScheduleSource')
  const schedule = t('memory.updateSchedule', source, intervalLabel(interval), pending)
  const costHint = !runsLocally(model) && t('memory.externalUpdateCost')
  const distinguishNamesakes = labEnabled(settings, 'namesakes', room.prefs)
  const fallback = workTitleParticipant(bot.title, room.prefs, bot.characters)
  const people = relationPeople(bot.characters, userName, relations, fallback, distinguishNamesakes)
  function stage(snapshot: MemorySnapshot, restore = draft?.restore ?? false, resolve = false) {
    setError('')
    const base = !resolve && stale && draft ? draft.base : { memory: room.memory, processed: room.processed }
    setDraft(sameValue(base, snapshot) ? undefined : { base, value: snapshot, restore })
  }
  function change(patch: Partial<Memory>) {
    stage({ memory: { ...memory, ...patch }, processed })
  }
  async function run(action: 'save' | 'summary') {
    if (busy || locked || stale || (action === 'summary' && (generating || draft))) return
    setError('')
    setNotice(undefined)
    setBusy(action)
    try {
      if (action === 'summary') {
        await onSummarize()
        setNotice('summary')
        return
      }
      if (facts.some((f) => !f.content.trim())) {
        setTab('memory.longTerm')
        throw new Error(t('memory.emptyFact'))
      }
      if (facts.some((f) => f.keywords.some((k) => k.trim().length > 100))) {
        setTab('memory.longTerm')
        throw new Error(t('memory.keywordTooLong'))
      }
      const keys = new Set<string>()
      for (const fact of facts.filter(currentFact)) {
        if (incompleteKey(fact)) {
          setTab('memory.longTerm')
          throw new Error(t('memory.subjectAttributeRequired'))
        }
        const key = factKey(fact)
        if (!key) continue
        if (keys.has(key)) {
          setTab('memory.longTerm')
          throw new Error(t('memory.duplicateActiveFact', factLabel(fact)))
        }
        keys.add(key)
      }
      const pairs = new Set<string>()
      const cleaned = relations.map(cleanRelation)
      for (const r of cleaned) {
        const { from, to, label } = r
        const pair = relationPair(r)
        const ambiguous =
          relationsOnly &&
          (people.unresolved(from, r.fromId) || people.unresolved(to, r.toId)) &&
          !room.memory.relations.some((prior) => prior.id === r.id && relationPair(prior) === pair)
        if (!from || !to || !label || sameEndpoint(r) || pairs.has(pair) || ambiguous) {
          setTab('relationship.current')
          setEditing(r.id)
          if (ambiguous)
            throw new Error(
              distinguishNamesakes ? t('relationship.selectNamesake') : t('relationship.enableNamesakes'),
            )
          throw new Error(
            pairs.has(pair) ? t('relationship.duplicateDirection') : t('relationship.incomplete'),
          )
        }
        pairs.add(pair)
      }
      await onSave(
        {
          processed,
          memory: {
            summary: memory.summary.trim(),
            relations: cleaned,
            facts: facts.map((f) => ({
              ...f,
              subject: f.subject?.trim() || undefined,
              attribute: f.attribute?.trim() || undefined,
              content: f.content.trim(),
              keywords: [...new Set(f.keywords.map((k) => k.trim()).filter(Boolean))],
            })),
          },
        },
        draft?.restore,
      )
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : t('memory.updateFailed'))
    } finally {
      setBusy(undefined)
    }
  }

  return (
    <div className="memory-panel stack" aria-busy={!!busy}>
      <nav className="tabs" aria-label={t('memory.sections')}>
        {(relationsOnly ? relationTabs : tabs).map((item) => (
          <button
            key={item}
            className={tab === item ? 'active' : ''}
            aria-pressed={tab === item}
            onClick={() => setTab(item)}
            disabled={!!busy}
          >
            {t(item)}
            {item === 'memory.longTerm' && suggestions > 0 && (
              <span className="memory-badge">{t('memory.reviewCount', suggestions)}</span>
            )}
          </button>
        ))}
      </nav>
      {generating && <small role="status">{t('memory.editDuringGeneration')}</small>}
      {updateIssue && !generating ? (
        <div className="error" role="alert">
          {localizeMessage(updateIssue)}{' '}
          <a href={'#chat/' + room.id + '/memory-output'}>{t('chat.memoryModelSettings')}</a>
        </div>
      ) : (
        notice && (
          <div role="status" className="hint">
            {notice === 'summary' ? t('memory.updateRequested') : t('history.memoryVersionLoaded')}
          </div>
        )
      )}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      {tab === 'common.summary' && (
        <>
          <section className="panel stack memory-latest" aria-label={t('memory.latestTurnSummary')}>
            <div className="row memory-between">
              <strong>
                {latest
                  ? t(
                      'memory.turnWithSource',
                      latest.turn,
                      latest.source === 'model' ? t('memory.modelSummarySuffix') : t('memory.excerptSuffix'),
                    )
                  : t('memory.byTurn')}
              </strong>
              <button
                className="fact-highlight"
                disabled={!onSearch || !!busy || !!draft || locked}
                onClick={onSearch}
              >
                {t('memory.viewChunks', room.chunks?.length ?? 0)}
              </button>
            </div>
            <p>
              {latest?.summary
                ? renderNames(latest.summary, { title: bot.title, userName })
                : t('memory.noTurnYet')}
            </p>
            <div className="row memory-between">
              <div className="hint">
                {providerName(model.provider)} · {modelName || t('common.modelNotSet')}
                <br />
                {schedule}
              </div>
              <button
                className="secondary"
                disabled={locked || generating || !!busy || !!draft || !pending}
                onClick={() => run('summary')}
              >
                <Sparkles size={16} />
                {busy === 'summary' ? t('memory.summarizing') : t('memory.summarizeNow')}
              </button>
            </div>
            <div className="hint">
              {!pending
                ? t('memory.noPendingTurns')
                : draft
                  ? t('memory.saveBeforeSummary')
                  : t('memory.summaryHint')}
              {pending > 0 && costHint}
            </div>
          </section>
          <label className="field">
            {t('memory.sharedMemo')}
            <textarea
              rows={3}
              maxLength={10000}
              value={memory.summary}
              placeholder={t('memory.memoPlaceholder')}
              disabled={!!busy}
              onChange={(e) => change({ summary: e.target.value })}
            />
            <small>{t('memory.legacyMemoHint')}</small>
          </label>
        </>
      )}
      {tab === 'memory.longTerm' && (
        <>
          <div className="row memory-between">
            <span className="hint">{t('memory.factRecallHint', room.prefs.factLimit)}</span>
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() =>
                change({
                  facts: [
                    ...facts,
                    {
                      id: crypto.randomUUID(),
                      content: '',
                      keywords: [],
                      pinned: false,
                      validFrom: turn,
                      manual: true,
                    },
                  ],
                })
              }
            >
              <Plus size={16} />
              {t('memory.addFact')}
            </button>
          </div>
          <MemoryFacts facts={facts} turn={turn} busy={!!busy} edit={(facts) => change({ facts })} />
        </>
      )}
      {tab === 'relationship.current' && (
        <>
          <div className="row memory-between">
            <div>
              <strong>{t('relationship.currentCount', relations.length)}</strong>
              <p className="hint">
                {schedule}
                <br />
                {pending ? t('relationship.unregisteredHint') : t('relationship.noPendingTurns')}
                {pending > 0 && costHint}
              </p>
            </div>
            <button
              className="secondary"
              disabled={locked || generating || !!busy || !!draft || !pending}
              onClick={() => run('summary')}
            >
              <Sparkles size={15} />
              {busy === 'summary' ? t('relationship.analyzing') : t('relationship.updateNow')}
            </button>
          </div>
          <RelationEditor
            bot={bot}
            room={room}
            userName={userName}
            people={people}
            relations={relations}
            editing={editing}
            setEditing={setEditing}
            busy={!!busy}
            change={change}
          />
        </>
      )}
      {tab === 'relationship.changeHistory' && (
        <RelationHistory
          room={room}
          characters={bot.characters}
          userName={userName}
          distinguishNamesakes={distinguishNamesakes}
        />
      )}
      {tab === 'history.title' && (
        <MemoryHistory
          room={room}
          characters={bot.characters}
          userName={userName}
          distinguishNamesakes={distinguishNamesakes}
          load={(snapshot) => {
            if (draft && !confirm(t('history.confirmDiscardMemory'))) return
            stage(snapshot, true, true)
            setTab('common.summary')
            setNotice('restored')
          }}
        />
      )}
      <div className="actions">
        {stale ? (
          <div role="alert" className="error">
            {draft?.restore ? t('history.restoreConflict') : t('common.editConflict')}
            <button
              className="secondary"
              disabled={!!busy}
              onClick={() => stage({ memory, processed }, draft?.restore, true)}
            >
              {t('common.keepMyChanges')}
            </button>
          </div>
        ) : locked && !busy ? (
          <small role="status">{t('chat.reviewLatestBeforeSave')}</small>
        ) : null}
        <button className="secondary" disabled={!!busy} onClick={onCancel ?? onClose}>
          {draft ? t('common.cancel') : t('common.close')}
        </button>
        <button
          className="primary"
          disabled={locked || stale || !draft || !!busy}
          onClick={() => run('save')}
        >
          {busy === 'save' ? t('common.saving') : relationsOnly ? t('relationship.save') : t('memory.save')}
        </button>
      </div>
    </div>
  )
}
