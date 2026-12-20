import { useEffect, useMemo, useState } from 'react'
import { BookOpen, ChevronRight, Flag, MapPin, ReceiptText, ScrollText } from 'lucide-react'
import { completedTurns, currentFact, type Bot, type Room } from '../../../shared/types.ts'
import { localImageUrl } from '../../../shared/works/gallery.ts'
import type { Panel } from './sessionTypes.ts'
import { sceneStatus } from './sceneStatus.ts'
import './sceneOverview.css'

type Scene = { room: Room; bot: Bot }
type Props = Scene & {
  onJump: (index: number) => void
  open: (panel: Panel) => void
  locked?: boolean
  showReceipt?: () => void
}

function useScene({ room, bot }: Scene) {
  const { messages } = room
  const { components } = bot
  const name = bot.stateWidget?.name ?? 'Status'
  const turn = useMemo(() => completedTurns(messages), [messages])
  const source = useMemo(() => ({ messages, components, name }), [messages, components, name])
  const [parsed, setParsed] = useState<{ source: typeof source; status: ReturnType<typeof sceneStatus> }>()
  useEffect(() => {
    if (!source.components.some((c) => c.name === source.name)) return
    if (!source.messages.some((m) => m.role === 'assistant' && m.content.includes('<' + source.name))) return
    let cancelled = false
    // Reuse the renderer's lazy parser, without mounting or executing the widget.
    import('../../widgets/component.ts')
      .then(({ widgetInputs }) => {
        if (!cancelled)
          setParsed({
            source,
            status: sceneStatus(source.messages, source.components, source.name, widgetInputs),
          })
      })
      .catch(() => {}) // Keep the saved conversation and memory available offline.
    return () => {
      cancelled = true
    }
  }, [source])
  const status = parsed?.source === source ? parsed.status : undefined
  const basis = status?.turn ?? turn
  const label = (basis ? basis + '턴' : '첫 장면') + (status && basis !== turn ? ' 기준' : '')
  return { turn, status, label }
}

export function SceneStrip({ room, bot, show }: Scene & { show: () => void }) {
  const { status, label } = useScene({ room, bot })
  return (
    <button type="button" className="scene-strip" onClick={show}>
      <MapPin size={15} />
      <span>{status?.place || '현재 장면'}</span>
      <small>
        {status?.time ? status.time + ' · ' : ''}
        {label}
      </small>
      <ChevronRight size={15} />
    </button>
  )
}

export function SceneOverview({ room, bot, onJump, open, locked, showReceipt }: Props) {
  const { turn, status, label } = useScene({ room, bot })
  const chunk = room.chunks?.at(-1)
  const lore = room.lastAnswerLore
  const last = room.messages.findLastIndex((message) => message.role === 'assistant')
  const facts = room.memory.facts.filter(currentFact)
  const summary =
    room.memory.summary.trim() || facts.find((fact) => fact.pinned)?.content || facts.at(-1)?.content
  const cover = localImageUrl.test(bot.cover) && bot.cover
  const meta = [label, status?.date, room.prefs.userName].filter(Boolean)
  return (
    <div className="scene-overview">
      <div className="scene-cover" aria-hidden="true">
        {cover ? <img src={cover} alt="" /> : <BookOpen size={32} strokeWidth={1.35} />}
      </div>
      <div className="scene-place">
        <strong>{status?.place || bot.title}</strong>
        {status?.time && <small>{status.time}</small>}
      </div>
      <div className="scene-meta">{meta.join(' · ')}</div>
      {status?.goal && (
        <section>
          <h3>
            <Flag size={15} />
            지금 할 일
          </h3>
          <p>{status.goal}</p>
        </section>
      )}
      {status && (
        <button className="scene-link" onClick={() => onJump(status.index)}>
          최근 상태창으로 이동 <ChevronRight size={15} />
        </button>
      )}
      {chunk?.summary && (
        <section>
          <h3>
            <ScrollText size={15} />
            {chunk.turn}턴 {chunk.source === 'model' ? '요약' : '대화 발췌'}
          </h3>
          <p>{chunk.summary.replace(/\*\*([^*]+)\*\*/g, '$1')}</p>
          {last >= 0 && (
            <button className="scene-link" onClick={() => onJump(last)}>
              최근 답변으로 이동 <ChevronRight size={15} />
            </button>
          )}
        </section>
      )}
      <section>
        <h3>
          <BookOpen size={15} />
          저장된 기억
        </h3>
        {summary ? (
          <p>{summary}</p>
        ) : (
          <p className="scene-empty">
            {turn ? '아직 저장된 기억이 없습니다.' : '대화를 시작하면 이곳에서 기억을 확인할 수 있어요.'}
          </p>
        )}
        <button className="scene-link" disabled={locked} onClick={() => open('memory')}>
          기억 관리 · 장기 기억 {facts.length}개 <ChevronRight size={15} />
        </button>
      </section>
      {lore && (
        <section>
          <h3>
            <ReceiptText size={15} />
            최근 답변
          </h3>
          <button className="scene-link" disabled={!showReceipt} onClick={showReceipt}>
            참고한 로어 {lore.count}개{lore.linked ? ' · 인물 연결 ' + lore.linked + '개' : ''}
            <ChevronRight size={15} />
          </button>
        </section>
      )}
    </div>
  )
}
