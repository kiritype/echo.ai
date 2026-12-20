import type { Ref } from 'react'
import type { Settings } from '../../../shared/types.ts'
import { roomDefaults, type DraftProps, type SettingError } from '../editorDraft.ts'
import type { EditorFields } from '../EditorFields.tsx'
import { LoreEditor } from '../lore/LoreEditor.tsx'
import type { CollectionControls } from './Collection.tsx'

type RuleProps = DraftProps &
  Pick<EditorFields, 'textEditor'> & {
    invalidControl: Ref<HTMLInputElement>
    settingError?: SettingError
  }

export function PromptSection({
  draft,
  edit,
  settings,
  textEditor,
  invalidControl,
  settingError,
}: RuleProps & { settings: Settings }) {
  const defaults = roomDefaults(draft)
  return (
    <>
      <div className="hint">
        {'{{user}}는 내 프로필 이름, {{char}}는 사용 중인 첫 번째 인물의 이름으로 바뀝니다.'}
      </div>
      <details className="panel">
        <summary>먼저 적용되는 플랫폼 프롬프트 · 전체 설정</summary>
        <pre className="editor-history-text">{settings.platformPrompt || '지침 없음'}</pre>
      </details>
      {textEditor('메인 프롬프트', draft.prompt, (prompt) => edit({ prompt }), 15)}
      <label className="row">
        <input
          type="checkbox"
          checked={draft.autoImageKeys !== false}
          onChange={(e) => edit({ autoImageKeys: e.target.checked })}
        />
        공용 이미지 키 자동 안내
      </label>
      <div className="hint">
        작품에 별도 출력 규칙과 코드표가 있다면 여기에 모두 적고 자동 안내를 끄세요.
        개별 사용 지침과 인물 표정은 유지됩니다.
        {draft.imagePack && ' 연결된 이미지 묶음은 필요한 키만 불러옵니다. 예시 · <img="A.default">'}
      </div>
      <details className="panel editor-settings">
        <summary>새 채팅 기본값</summary>
        <div className="stack">
          <p className="hint">한도와 추가 지침은 새 방에만 복사합니다. 분기는 원래 방의 값을 유지합니다.</p>
          <label className="field">
            로어북 한도 (자)
            <input
              ref={invalidControl}
              aria-invalid={settingError?.field === 'loreBudget'}
              type="number"
              min={0}
              max={32000}
              value={defaults.loreBudget}
              onChange={(e) =>
                edit({
                  roomDefaults: {
                    ...defaults,
                    loreBudget: Number(e.target.value),
                  },
                })
              }
            />
            {settingError?.field === 'loreBudget' && (
              <span className="error" role="alert">
                {settingError.message}
              </span>
            )}
          </label>
          <label className="field">
            추가 요약 지침
            <textarea
              rows={4}
              maxLength={2000}
              value={defaults.summaryGuide}
              onChange={(e) =>
                edit({
                  roomDefaults: {
                    ...defaults,
                    summaryGuide: e.target.value,
                  },
                })
              }
            />
          </label>
          {draft.roomDefaults && (
            <button type="button" className="secondary" onClick={() => edit({ roomDefaults: undefined })}>
              한도와 추가 지침 초기화
            </button>
          )}
        </div>
      </details>
    </>
  )
}

type LoreProps = RuleProps & {
  list: CollectionControls
  castLabels: ReadonlyMap<string, string>
  userName: string
  importLore: (file: File) => void
  exportLore: () => void
}

export function LoreSection({
  draft,
  edit,
  list,
  castLabels,
  userName,
  importLore,
  exportLore,
  textEditor,
  invalidControl,
  settingError,
}: LoreProps) {
  const { components, stateWidget } = draft
  return (
    <>
      <details className="panel editor-settings">
        <summary>검색 규칙과 상태창 연동</summary>
        <div className="stack">
          <label className="row">
            <input
              type="checkbox"
              checked={draft.loreIncludeOpening !== false}
              onChange={(e) =>
                edit({
                  loreIncludeOpening: e.target.checked ? undefined : false,
                })
              }
            />
            첫 장면에서도 로어북 키워드 검색
          </label>
          <label className="row">
            <input
              type="checkbox"
              checked={draft.preferLongerNames ?? false}
              onChange={(e) => edit({ preferLongerNames: e.target.checked || undefined })}
            />
            인물 이름이나 키워드가 겹치면 더 긴 표현 우선
          </label>
          {components.length > 0 && (
            <label className="field">
              상태창으로 사용할 JSX
              <select
                value={stateWidget?.name ?? ''}
                onChange={(e) =>
                  edit({
                    stateWidget: e.target.value ? { name: e.target.value, keywordProps: [] } : undefined,
                  })
                }
              >
                <option value="">로어북에서 상태창 자동 인식</option>
                {components.map((c) => (
                  <option key={c.id} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
              {!stateWidget && (
                <span className="hint">
                  Status, StatusBoard 등으로 등록된 최근 상태창의 문자열에서 키워드를 찾습니다. 이름이 다르면
                  위에서 선택하세요.
                </span>
              )}
            </label>
          )}
          {stateWidget && (
            <label className="field">
              로어북 키워드를 읽을 속성
              <input
                ref={invalidControl}
                aria-invalid={settingError?.field === 'keywordProps'}
                value={stateWidget.keywordProps.join(',')}
                placeholder="예) chapter, notice"
                onChange={(e) =>
                  edit({
                    stateWidget: {
                      ...stateWidget,
                      keywordProps: e.target.value.split(','),
                    },
                  })
                }
              />
              {settingError?.field === 'keywordProps' && (
                <span className="error" role="alert">
                  {settingError.message}
                </span>
              )}
              <span className="hint">
                비우면 모든 문자열을 검색합니다. 특정 속성만 검색하려면 이름을 쉼표로 구분하세요. 지정한
                속성의 @코드는 검색 범위를 지나도 최신 상태창에서 찾습니다.
              </span>
            </label>
          )}
        </div>
      </details>
      <LoreEditor
        {...list}
        draft={draft}
        userName={userName}
        labels={castLabels}
        change={(lore) => edit({ lore })}
        importLore={importLore}
        exportLore={exportLore}
        textEditor={textEditor}
      />
    </>
  )
}
