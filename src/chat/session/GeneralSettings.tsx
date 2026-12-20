import { Download, FlaskConical, History, Palette } from 'lucide-react'
import { labEnabled, roomLabs } from '../../../labs/registry.ts'
import type { Room } from '../../../shared/types.ts'
import { Disclosure, Slider, Toggle } from './SessionControls.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

function download(room: Room, type: 'json' | 'txt') {
  const {
    title,
    messages,
    prefs: { userName },
  } = room
  const data =
    type === 'json'
      ? JSON.stringify({ title, userName, messages }, null, 2)
      : [
          title,
          ...messages.map(
            (turn) => '[' + (turn.role === 'user' ? userName : '캐릭터') + ']\n' + turn.content,
          ),
        ].join('\n\n')
  const link = document.createElement('a')
  const mime = type === 'json' ? 'application/json' : 'text/plain'
  link.href = URL.createObjectURL(new Blob([data], { type: mime + ';charset=utf-8' }))
  link.download = title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 80) + '.' + type
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

export function GeneralSettings({
  room,
  prefs,
  title,
  settings,
  edit,
  link,
  exportBook,
}: RoomSettingsEditor & { title: string; exportBook?: (format: 'pdf' | 'epub') => void }) {
  return (
    <>
      <div className="sp-label">채팅방 이름</div>
      <input
        aria-label="채팅방 이름"
        maxLength={100}
        value={title}
        onChange={(e) => edit({}, e.target.value)}
      />
      {link('rooms', '채팅방 목록', <History size={16} />)}
      {roomLabs.length > 0 && (
        <Disclosure title="실험실" icon={<FlaskConical size={16} />}>
          {roomLabs.map(({ id, name, description }) => (
            <label className="field" key={id}>
              {name}
              <select
                value={String(prefs.labs?.[id] ?? '')}
                onChange={(event) => {
                  const value = event.target.value
                  edit({ labs: { ...prefs.labs, [id]: value === '' ? null : value === 'true' } })
                }}
              >
                <option value="">전체 설정 따르기 · {labEnabled(settings, id) ? '켜짐' : '꺼짐'}</option>
                <option value="true">이 방에서 켜기</option>
                <option value="false">이 방에서 끄기</option>
              </select>
              <small>{description}</small>
            </label>
          ))}
        </Disclosure>
      )}
      <Toggle
        label="답변의 외부 이미지 표시"
        checked={prefs.externalImages !== false}
        hint="저장된 답변의 HTTPS 이미지를 불러옵니다. 이미지 서버에 접속 IP와 요청한 이미지 주소가 전달됩니다."
        change={(externalImages) => edit({ externalImages })}
      />
      <Disclosure title="채팅방 설정" icon={<Palette size={16} />}>
        <Slider
          label="글자 크기"
          min={12}
          max={24}
          unit="px"
          value={prefs.fontSize}
          change={(fontSize) => edit({ fontSize })}
        />
        <Slider
          label="줄 간격"
          min={1.4}
          max={2.6}
          step={0.05}
          value={prefs.lineHeight}
          change={(lineHeight) => edit({ lineHeight })}
        />
        <Toggle label="대사 강조" checked={prefs.dialogue} change={(dialogue) => edit({ dialogue })} />
        <div className="sp-card" style={{ fontSize: prefs.fontSize, lineHeight: prefs.lineHeight }}>
          <em className="echo-rich-narration">창밖의 빗소리가 잠시 멎었다.</em>
          <br />
          <span className={prefs.dialogue ? 'echo-rich-dialogue' : undefined}>“지금 내 목소리가 들려?”</span>
        </div>
      </Disclosure>
      {link('context', '입력 컨텍스트 미리보기', <FlaskConical size={16} />)}
      <Disclosure title="대화 내보내기" icon={<Download size={16} />}>
        <div className="sp-options">
          {(['pdf', 'epub'] as const).map((format) => (
            <button
              key={format}
              type="button"
              disabled={!exportBook || !room.messages.length}
              onClick={() => exportBook?.(format)}
            >
              {format.toUpperCase()}
            </button>
          ))}
        </div>
        <small>
          {!room.messages.length
            ? '저장된 메시지가 없습니다.'
            : !exportBook
              ? '설정 변경을 저장하거나 취소한 뒤 PDF와 EPUB을 만들 수 있습니다.'
              : 'PDF와 EPUB에는 시작 메시지부터 전체 대화와 이미지가 들어갑니다.'}
        </small>
        <div className="sp-options">
          {(['json', 'txt'] as const).map((type) => (
            <button key={type} type="button" onClick={() => download({ ...room, title, prefs }, type)}>
              {type.toUpperCase()}
            </button>
          ))}
        </div>
      </Disclosure>
    </>
  )
}
