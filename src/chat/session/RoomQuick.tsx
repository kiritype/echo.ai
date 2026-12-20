import { BookOpen, Cpu, Globe, NotebookText, Settings2, SlidersHorizontal, User, Users } from 'lucide-react'
import { modelInfo } from '../../../shared/models/modelCatalog.ts'
import { activeModel } from '../../../shared/models/modelRoutes.ts'
import { supportsSearchChat } from '../../../shared/models/searchChat.ts'
import { flexUnavailable, roomTier } from '../../../shared/models/serviceTier.ts'
import type { Prefs, Room, Settings } from '../../../shared/types.ts'
import { RoomSearchChat } from './RoomSearchChat.tsx'
import { RoomTier } from './RoomTier.tsx'
import type { SessionTab } from './SessionPanel.tsx'
import './RoomQuick.css'

const sections = [
  ['output', '입출력', Cpu],
  ['cast', '등장인물', Users],
  ['memory', '기억·관계', BookOpen],
  ['persona', '페르소나', User],
  ['notes', '노트', NotebookText],
  ['general', '일반', Settings2],
] as const

type RoomProps = { room: Room; settings: Settings }

export function RoomQuick({
  room,
  settings,
  prefs,
  edit,
  details,
  locked,
}: RoomProps & {
  prefs: Prefs
  edit: (patch: Partial<Prefs>) => void
  details: (tab: SessionTab) => void
  locked: boolean
}) {
  return (
    <>
      <fieldset className="room-quick" disabled={locked} aria-label={room.title + ' 빠른 설정'}>
        <legend>이 방만 · 다음 전송부터</legend>
        <RoomTier prefs={prefs} settings={settings} edit={edit} />
        <RoomSearchChat prefs={prefs} settings={settings} edit={edit} />
      </fieldset>
      <div className="room-quick-models">
        <small>모델 배정 · 모든 방 공통</small>
        <div>대화 · {settings.chat.model || '모델 미설정'}</div>
        <div>기억 · {activeModel(settings, 'memory').model || '모델 미설정'}</div>
      </div>
      <div className="room-quick-links" role="group" aria-label="방 상세 설정">
        {sections.map(([tab, label, Icon]) => (
          <button key={tab} type="button" onClick={() => details(tab)}>
            <Icon size={15} aria-hidden="true" />
            {label}
          </button>
        ))}
      </div>
    </>
  )
}

export function RoomShortcuts({ room, settings, show }: RoomProps & { show: () => void }) {
  const { chat } = settings
  const { prefs } = room
  const flex = modelInfo(settings, chat).flex
  const tier = flexUnavailable(chat, prefs.flex?.chat, flex)
    ? '확인 필요'
    : roomTier(chat, prefs.flex?.chat, flex) === 'flex'
      ? 'Flex'
      : '일반'
  const model = chat.model || '모델 미설정'
  const web = supportsSearchChat(chat) && !!prefs.searchChat
  const search = web ? '서치챗 허용' : '서치챗 꺼짐'
  return (
    <div className="room-shortcuts">
      <button type="button" onClick={show} title={'방 설정 열기 · ' + model + ' · ' + tier}>
        <SlidersHorizontal size={14} aria-hidden="true" />
        <span>{model.replace(/^models\//, '')}</span> · {tier}
      </button>
      <button type="button" onClick={show} title={'방 설정 열기 · ' + search} data-enabled={web}>
        <Globe size={14} aria-hidden="true" />
        {search}
      </button>
    </div>
  )
}
