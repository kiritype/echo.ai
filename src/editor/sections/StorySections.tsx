import { Plus, Trash2 } from 'lucide-react'
import type { Bot } from '../../../shared/types.ts'
import type { DraftProps } from '../editorDraft.ts'
import type { EditorFields } from '../EditorFields.tsx'
import { SpeakerFormat } from '../../shared/ui/SpeakerFields.tsx'

export function BasicsSection({ draft, edit, portrait }: DraftProps & Pick<EditorFields, 'portrait'>) {
  return (
    <div className="editor-basic">
      {portrait(draft.cover, '커버', (cover) => edit({ cover }))}
      <div className="stack">
        <label className="field">
          제목
          <input
            value={draft.title}
            maxLength={100}
            placeholder="이야기 또는 캐릭터 이름"
            required
            onChange={(e) => edit({ title: e.target.value })}
          />
        </label>
        <label className="field">
          소개
          <textarea
            rows={4}
            value={draft.description}
            maxLength={100000}
            placeholder="어떤 만남이 기다리고 있나요?"
            onChange={(e) => edit({ description: e.target.value })}
          />
        </label>
        <label className="field">
          태그
          <input
            value={draft.tags.join(',')}
            placeholder="미스터리, SF, 도시"
            onChange={(e) => edit({ tags: e.target.value.split(',') })}
          />
          <span className="hint">쉼표로 구분해 주세요.</span>
        </label>
        <SpeakerFormat value={draft.speakerFormat} change={(speakerFormat) => edit({ speakerFormat })} />
      </div>
    </div>
  )
}

type OpeningProps = DraftProps &
  Pick<EditorFields, 'textEditor'> & {
    scene?: NonNullable<Bot['openings']>[number]
    setSceneId: (id: string) => void
    updateScene: (patch: { title?: string; content?: string }) => void
  }

export function OpeningSection({ draft, edit, scene, setSceneId, updateScene, textEditor }: OpeningProps) {
  const openings = draft.openings ?? []
  const greeting = scene?.content ?? draft.greeting
  return (
    <>
      <div className="row editor-between">
        <div className="hint">여러 장면을 만들면 새 채팅을 시작할 때 첫 메시지를 고를 수 있습니다.</div>
        <button
          type="button"
          className="secondary"
          onClick={() => {
            const id = crypto.randomUUID()
            edit({
              openings: [
                ...openings,
                {
                  id,
                  title: '장면 ' + (openings.length + 2),
                  content: '',
                },
              ],
            })
            setSceneId(id)
          }}
        >
          <Plus size={16} />
          장면 추가
        </button>
      </div>
      <div className="row">
        <select aria-label="편집할 장면" value={scene?.id ?? ''} onChange={(e) => setSceneId(e.target.value)}>
          <option value="">기본 장면</option>
          {openings.map((o) => (
            <option key={o.id} value={o.id}>
              {o.title || '제목 없음'}
            </option>
          ))}
        </select>
        {scene && (
          <button
            type="button"
            className="icon"
            title="장면 삭제"
            onClick={() => {
              edit({ openings: openings.filter((s) => s !== scene) })
              setSceneId('')
            }}
          >
            <Trash2 size={16} />
          </button>
        )}
      </div>
      {scene && (
        <label className="field">
          장면 이름
          <input
            maxLength={100}
            value={scene.title}
            onChange={(e) => updateScene({ title: e.target.value })}
          />
        </label>
      )}
      {textEditor('첫 메시지', greeting, (content) => updateScene({ content }), 7)}
      <div className="hint">Markdown, HTML과 등록한 JSX를 사용할 수 있어요.</div>
    </>
  )
}
