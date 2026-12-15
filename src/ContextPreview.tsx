import { useState, useEffect } from 'react'
import type { Bot, Context, MemoryContext, PromptSource, Room, Settings } from '../shared.ts'
import { errorText, request } from './api.ts'

type Props = { room: Room; bot: Bot; settings: Settings; input: string }
const sourceNames: Record<PromptSource, string> = {
  global: '전체 설정',
  room: '이 채팅방',
  omitted: '생략',
}

export function ContextPreview(props: Props) {
  const [memory, setMemory] = useState(false)
  return (
    <div className="stack">
      <nav className="tabs" aria-label="컨텍스트 선택">
        <button className={memory ? '' : 'active'} aria-pressed={!memory} onClick={() => setMemory(false)}>
          대화 생성
        </button>
        <button className={memory ? 'active' : ''} aria-pressed={memory} onClick={() => setMemory(true)}>
          기억·관계 저장
        </button>
      </nav>
      <Preview key={memory ? 'memory' : 'chat'} {...props} memory={memory} />
    </div>
  )
}

function Preview({ room, bot, settings, input, memory }: Props & { memory: boolean }) {
  const [spec, show] = useState<Context | MemoryContext>()
  const [error, warn] = useState('')
  useEffect(() => {
    let stale = false
    const path = 'rooms/' + room.id
    const result = memory
      ? request<MemoryContext>(path + '/memory-context')
      : request<Context>(path + '/context', { content: input })
    result
      .then((value) => {
        if (!stale) show(value)
      })
      .catch((e) => {
        if (!stale) warn(errorText(e))
      })
    return () => {
      stale = true
    }
  }, [room.id, room.count, room.processed, input, memory])
  if (error)
    return (
      <div role="alert" className="error">
        {error}
      </div>
    )
  if (!spec) return <p className="hint">불러오는 중…</p>
  const chatModel = settings.chat.model
  const model = memory && settings.separate ? settings.memory.model : chatModel
  return (
    <>
      <div className="hint">
        <b>{model || '모델 미선택'}</b> ·{' '}
        {'consumed' in spec ? (
          spec.consumed ? (
            '미처리 메시지 ' + (room.count - room.processed) + '개 중 ' + spec.consumed + '개를 요약합니다.'
          ) : (
            '새로 요약할 메시지가 없습니다.'
          )
        ) : (
          <>
            현재 입력창 기준 약 {spec.estimatedTokens.toLocaleString()} /{' '}
            {settings.contextSize.toLocaleString()} 토큰 · 로어북 {spec.activatedLore.length}개 · 장기 기억{' '}
            {spec.activatedFacts.length}개
            <div>
              포함된 등장인물 {spec.activatedCharacters?.length ?? 0}명
              {!!spec.activatedCharacters?.length &&
                ' · ' +
                  bot.characters
                    .filter((c) => spec.activatedCharacters.includes(c.id))
                    .map((c) => c.name)
                    .join(' · ')}
            </div>
          </>
        )}
        {'sources' in spec && (
          <>
            <div>
              기억 지침 · <b>{sourceNames[spec.sources.memory]}</b> ／ 관계 지침 ·{' '}
              <b>{sourceNames[spec.sources.relation]}</b>
              {spec.sources.summaryGuide && ' ／ 추가 요약 지침 포함'}
            </div>
            <div>저장된 대화 기준입니다. 미리보기에서는 모델을 호출하지 않습니다.</div>
          </>
        )}
      </div>
      <div>
        <b>시스템 프롬프트</b>
        <pre className="panel">{spec.system}</pre>
      </div>
      {spec.messages.map((m, i) => (
        <div key={i}>
          <b>{memory ? '요약 대상 및 이전 기록' : m.role === 'user' ? room.prefs.userName : bot.title}</b>
          <pre className="panel">{memory ? JSON.stringify(JSON.parse(m.content), null, 2) : m.content}</pre>
        </div>
      ))}
    </>
  )
}
