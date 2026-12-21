import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen,
  Check,
  ChevronRight,
  Cpu,
  NotebookText,
  Pin,
  PinOff,
  Settings2,
  User,
  Users,
  X,
} from 'lucide-react'
import { characterNameKey, type Bot, type Prefs, type Room, type Settings } from '../../../shared/types.ts'
import { isSpeakerFormat, speakerFormatHint } from '../../../shared/chat/speakers.ts'
import { OutputSettings, outputLimits } from './OutputSettings.tsx'
import { MemorySettings } from './MemorySettings.tsx'
import type { PinnedTurnActions } from '../messages/PinnedTurns.tsx'
import { CopySize, nameConflict } from '../../vault/VaultCopies.tsx'
import { upload as uploadImage } from '../../shared/api/files.ts'
import { PersonaSettings } from './PersonaSettings.tsx'
import { NoteSettings } from './NoteSettings.tsx'
import { GeneralSettings } from './GeneralSettings.tsx'
import { SettingsTransfer } from '../../settings/SettingsTransfer.tsx'
import type { Panel } from './sessionTypes.ts'
import { RoomQuick } from './RoomQuick.tsx'
import { SceneOverview } from './SceneOverview.tsx'
import { ReceiptContent } from '../context/TokenReceipts.tsx'

export type SessionTab = (typeof tabs)[number][0] | 'scene' | 'quick' | 'receipts'
export type SessionState = 'clean' | 'dirty' | 'busy'
type Props = {
  room: Room
  locked?: boolean
  bot: Bot
  settings: Settings
  active: SessionTab
  setActive: (tab: SessionTab) => void
  cast: ReactNode
  canPin: boolean
  pinned: boolean
  pinnedTurns?: PinnedTurnActions
  onPin: (value: boolean) => void
  onState: (state: SessionState) => void
  onSave: (prefs: Prefs, title: string, baseUpdated: number) => Promise<void>
  onSaved: () => void
  onClose: () => void
  open: (panel: Panel) => void
  showReceipt?: () => void
  receiptKey?: string
  pendingTranscript?: ReactNode
}
const tabs = [
  ['cast', '등장인물', Users],
  ['output', '입출력', Cpu],
  ['persona', '페르소나', User],
  ['memory', '기억·관계', BookOpen],
  ['notes', '노트', NotebookText],
  ['general', '일반', Settings2],
] as const

export function SessionPanel({
  room,
  bot,
  settings,
  active,
  setActive,
  cast,
  canPin,
  pinned,
  pinnedTurns,
  onPin,
  locked,
  onState,
  onSave,
  onSaved,
  onClose,
  open,
  showReceipt,
  receiptKey,
  pendingTranscript,
}: Props) {
  const [draft, setDraft] = useState<Pick<Room, 'prefs' | 'title' | 'updated'>>()
  const { prefs, title, updated: baseUpdated } = draft ?? room
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const file = useRef<HTMLInputElement>(null)
  const container = useRef<HTMLElement>(null)
  const dirty = !!draft
  const readOnly = active === 'scene' || active === 'receipts'
  const detail = !readOnly && active !== 'quick'
  const stale = baseUpdated !== room.updated
  const nameChanged = prefs.userName.trim() !== room.prefs.userName
  const conflict = nameConflict(bot, prefs.userName)
  const blockedName =
    nameChanged &&
    conflict &&
    bot.characters.some(
      (person) => person.portable && characterNameKey(person.name) === characterNameKey(prefs.userName),
    )
  const budget = outputLimits(room, prefs, settings)
  const { effective, invalidInput, roomOutputMax } = budget
  useLayoutEffect(() => {
    onState(busy ? 'busy' : dirty ? 'dirty' : 'clean')
  }, [busy, dirty, onState])
  useLayoutEffect(() => {
    const target = detail ? 'nav' : '.sp-heading'
    if (!pinned)
      container.current
        ?.querySelector<HTMLButtonElement>(target + ' button[aria-pressed="true"]')
        ?.focus({ preventScroll: true })
  }, [pinned, detail])

  function edit(patch: Partial<Prefs>, nextTitle?: string) {
    setError('')
    setDraft((old) => ({
      updated: old?.updated ?? room.updated,
      title: nextTitle ?? old?.title ?? room.title,
      prefs: { ...(old?.prefs ?? room.prefs), ...patch },
    }))
  }

  async function upload(image: File) {
    setBusy('이미지 처리 중…')
    setError('')
    try {
      edit({ avatar: await uploadImage(image) })
    } catch (err) {
      setError(err instanceof Error ? err.message : '이미지를 불러오지 못했습니다.')
    } finally {
      setBusy('')
    }
  }

  async function save(next?: Panel) {
    if (busy) return
    if (next && !dirty) return open(next)
    if (locked || stale) return
    if (!isSpeakerFormat(prefs.speakerFormat ?? '')) {
      setActive('general')
      setError(speakerFormatHint)
      return
    }
    if (invalidInput) {
      setActive('output')
      setError('입력 한도를 모델이 허용하는 범위로 조정하세요.')
      return
    }
    if (!Number.isSafeInteger(prefs.maxTokens) || prefs.maxTokens < 128 || prefs.maxTokens > roomOutputMax) {
      setActive('output')
      setError('모델의 총 출력 한도를 확인하세요.')
      return
    }
    if (blockedName) {
      setActive('persona')
      setError('보관함에서 추가한 등장인물과 다른 페르소나 이름을 입력하세요.')
      return
    }
    if (!title.trim() || !prefs.userName.trim() || prefs.notes.some((n) => !n.title.trim())) {
      setActive(!title.trim() ? 'general' : !prefs.userName.trim() ? 'persona' : 'notes')
      setError(
        !title.trim()
          ? '채팅방 이름을 입력하세요.'
          : !prefs.userName.trim()
            ? '페르소나 이름을 입력하세요.'
            : '빈 노트 제목을 입력하세요.',
      )
      return
    }
    if (
      nameChanged &&
      (room.count > 0 || room.memory.relations.length > 0 || conflict) &&
      !confirm(
        (conflict ? '등장인물과 이름이 같아 관계가 섞일 수 있습니다. ' : '') +
          '이름을 바꾸면 과거 발화자 표시와 미요약 대화 해석도 바뀝니다. 저장된 본문과 기억, 관계는 그대로입니다. 이 방의 극중 이름을 변경할까요?',
      )
    )
      return
    setBusy('저장 중…')
    try {
      await onSave({ ...prefs, userName: prefs.userName.trim() }, title.trim(), baseUpdated)
      setDraft(undefined)
      onSaved()
      if (next) open(next)
    } catch (err) {
      setError(err instanceof Error ? err.message : '설정을 저장하지 못했습니다.')
    } finally {
      setBusy('')
    }
  }

  function link(panel: Panel, label: string, icon: ReactNode, hint?: string) {
    return (
      <button
        type="button"
        className="sp-link"
        disabled={(dirty && (locked || stale)) || (locked && (panel === 'memory' || panel === 'relations'))}
        onClick={() => save(panel)}
      >
        {icon}
        <span>
          <strong>{label}</strong>
          {hint && <small>{hint}</small>}
        </span>
        {dirty && <small>저장 후 이동</small>}
        <ChevronRight size={15} />
      </button>
    )
  }

  const editor = { room, prefs, settings, edit, link }
  return (
    <section
      className="session-panel"
      id="session-settings"
      aria-label="채팅방 설정"
      data-tab={active}
      ref={container}
      role={pinned ? 'region' : 'dialog'}
      aria-modal={!pinned || undefined}
    >
      <div className="sp-heading" role="group" aria-label="채팅방 패널">
        {(
          [
            ['scene', '현재 장면'],
            ['quick', '방 설정'],
            ['receipts', '영수증'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            className="panel-tab"
            aria-pressed={key === active || (key === 'quick' && detail)}
            disabled={!!busy || (dirty && key !== 'quick')}
            onClick={() => setActive(key)}
          >
            {label}
          </button>
        ))}
        <div className="spacer" />
        {canPin && (
          <button
            type="button"
            className="icon"
            title={pinned ? '고정 해제' : '패널 고정'}
            aria-pressed={pinned}
            onClick={() => onPin(!pinned)}
          >
            {pinned ? <PinOff size={16} /> : <Pin size={16} />}
          </button>
        )}
        <button type="button" className="icon" title="채팅방 설정 닫기" disabled={!!busy} onClick={onClose}>
          <X size={18} />
        </button>
      </div>
      {detail && (
        <nav aria-label="채팅방 설정 항목">
          {tabs.map(([key, label, Icon]) => (
            <button
              type="button"
              key={key}
              disabled={!!busy}
              aria-pressed={active === key}
              onClick={() => setActive(key)}
            >
              <Icon size={17} />
              {label}
            </button>
          ))}
        </nav>
      )}
      <fieldset
        className="sp-body sp-stack"
        key={active}
        disabled={!!busy || (locked && !dirty && active !== 'cast' && !readOnly && active !== 'quick')}
      >
        {locked && !dirty && active !== 'cast' && !readOnly && (
          <small role="status">진행 중인 작업이나 메시지 편집이 끝나면 설정을 바꿀 수 있어요.</small>
        )}
        {active === 'scene' && (
          <SceneOverview
            room={room}
            bot={bot}
            open={open}
            locked={!!locked}
            showReceipt={showReceipt}
            onJump={(i) => pinnedTurns?.onJump(i)}
          />
        )}
        {active === 'receipts' && <ReceiptContent key={room.updated + ':' + receiptKey} roomId={room.id} />}
        {active === 'quick' && (
          <RoomQuick
            room={room}
            settings={settings}
            prefs={prefs}
            edit={edit}
            details={setActive}
            locked={!!locked}
          />
        )}
        {active === 'cast' && cast}
        {active === 'output' && (
          <OutputSettings
            {...editor}
            budget={budget}
            lore={bot.lore}
            prompt={bot.imagePack || bot.autoImageKeys !== undefined ? bot.prompt : undefined}
          />
        )}
        {active === 'persona' && (
          <PersonaSettings
            prefs={prefs}
            edit={edit}
            file={file}
            upload={upload}
            conflict={conflict}
            blockedName={blockedName}
          />
        )}
        {(active === 'memory' || active === 'general') && pendingTranscript}
        {active === 'memory' && !pendingTranscript && (
          <MemorySettings {...editor} pinnedTurns={pinnedTurns} locked={locked} dirty={dirty} />
        )}
        {active === 'notes' && <NoteSettings prefs={prefs} edit={edit} />}
        {(active === 'persona' || active === 'notes') && (
          <CopySize
            profile={prefs}
            notes={prefs.notes.filter((n) => n.enabled)}
            note={prefs.note}
            limit={effective}
          />
        )}
        {active === 'general' && !pendingTranscript && (
          <>
            <SettingsTransfer
              scope="room"
              settings={settings}
              prefs={prefs}
              work={bot.roomDefaults}
              edit={edit}
              disabled={!!locked || !!busy || stale}
            />
            <GeneralSettings {...editor} title={title} workFormat={bot.speakerFormat} exportBook={dirty ? undefined : open} />
          </>
        )}
      </fieldset>
      {(dirty || busy || error) && (
        <div className="sp-footer">
          {stale ? (
            <div className="error" role="alert">
              편집 중 대화가 변경되었습니다. 필요한 내용을 복사한 뒤 변경을 취소하고 다시 수정하세요.
            </div>
          ) : locked && !busy ? (
            <small role="status">최신 대화를 확인한 뒤 저장할 수 있습니다.</small>
          ) : error ? (
            <div className="error" role="alert">
              {error}
            </div>
          ) : (
            !busy && (
              <small className="sp-save-hint" role="status">
                설정을 저장하거나 취소하면 대화와 인물 변경을 계속할 수 있어요.
              </small>
            )
          )}
          <button
            type="button"
            className="secondary"
            disabled={!!busy}
            onClick={() => {
              setDraft(undefined)
              setError('')
            }}
          >
            변경 취소
          </button>
          <button
            type="button"
            className="primary"
            disabled={!!busy || locked || stale || !dirty}
            onClick={() => save()}
          >
            {!busy && <Check size={15} />}
            {busy || (active === 'quick' ? '이 방에 적용' : '저장')}
          </button>
        </div>
      )}
    </section>
  )
}
