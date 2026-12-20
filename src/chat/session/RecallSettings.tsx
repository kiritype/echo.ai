import { activeModel, runsLocally } from '../../../shared/models/modelRoutes.ts'
import {
  completedTurns,
  defaultChunkTurns,
  defaultHistoryTurns,
  defaultRecall,
  defaultSensitivity,
} from '../../../shared/types.ts'
import { Slider } from './SessionControls.tsx'
import type { RoomSettingsEditor } from './sessionTypes.ts'

const presets = [
  { historyTurns: 5, chunkTurns: 10, sensitivity: 25, limit: 3 },
  {
    historyTurns: defaultHistoryTurns,
    chunkTurns: defaultChunkTurns,
    sensitivity: defaultSensitivity,
    limit: defaultRecall.limit,
  },
  { historyTurns: 20, chunkTurns: 40, sensitivity: 75, limit: 10 },
]
const searchModes = [
  ['off', '사용 안 함'],
  ['keyword', '키워드'],
  ['hybrid', '키워드+의미'],
] as const

function rangeLabel(end: number, count: number) {
  if (end <= 0) return '해당 턴 없음'
  if (!count) return '사용 안 함'
  const start = Math.max(1, end - count + 1)
  return start === end ? end + '턴' : `${start}~${end}턴`
}

export function RecallSettings({ room, prefs, settings, edit }: Omit<RoomSettingsEditor, 'link'>) {
  const recall = prefs.recall ?? defaultRecall
  const chunkTurns = prefs.chunkTurns ?? defaultChunkTurns
  const sensitivity = prefs.sensitivity ?? defaultSensitivity
  const turns = completedTurns(room.messages)
  const previous = turns - prefs.historyTurns
  const older = previous - chunkTurns
  const paused = prefs.historyTurns === 0
  const searchMode = paused || !recall.enabled ? 'off' : (prefs.searchMode ?? 'hybrid')
  const model = activeModel(settings, 'chat')
  return (
    <>
      <div className="sp-options" role="group" aria-label="기억 범위와 검색 감도">
        {presets.map(({ historyTurns, chunkTurns: chunks, sensitivity: level, limit }, i) => (
          <button
            type="button"
            key={i}
            aria-pressed={
              prefs.historyTurns === historyTurns &&
              chunkTurns === chunks &&
              sensitivity === level &&
              recall.limit === limit
            }
            onClick={() =>
              edit({ historyTurns, chunkTurns: chunks, sensitivity: level, recall: { ...recall, limit } })
            }
          >
            {['간결하게', '기본', '넉넉하게'][i]}
          </button>
        ))}
      </div>
      <div className="sp-card sp-recall" role="group" aria-label="다음 답변의 기억 참조 범위">
        <Slider
          label="최근 원문"
          value={prefs.historyTurns}
          max={100}
          unit="턴"
          detail={rangeLabel(turns, prefs.historyTurns)}
          change={(historyTurns) => edit({ historyTurns })}
        />
        <Slider
          label="이전 청크 전문"
          value={chunkTurns}
          max={100}
          unit="턴"
          detail={paused ? '일시 중지' : rangeLabel(previous, chunkTurns)}
          disabled={paused}
          change={(chunkTurns) => edit({ chunkTurns })}
        />
        <div
          className="sp-search-mode"
          role="group"
          aria-label="이전 청크 자동 검색"
          aria-describedby="sp-mode-hint"
        >
          <span>자동 검색</span>
          <div className="sp-options">
            {searchModes.map(([mode, label]) => (
              <button
                type="button"
                key={mode}
                disabled={paused}
                aria-pressed={mode === searchMode}
                onClick={() => {
                  if (mode !== searchMode)
                    edit({
                      recall: { ...recall, enabled: mode !== 'off' },
                      ...(mode !== 'off' && { searchMode: mode }),
                    })
                }}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
        <small id="sp-mode-hint">
          {paused
            ? '최근 원문을 0턴으로 설정해도 고정한 대화의 원문은 포함합니다.'
            : searchMode === 'off'
              ? '이전 청크와 직접 선택한 대화는 계속 사용합니다.'
              : searchMode === 'keyword'
                ? '이 PC에서 일치하는 단어로만 찾습니다.'
                : '이 PC에서 뜻도 비교합니다. 검색 결과가 없을 수 있습니다.'}
        </small>
        {!paused && (
          <Slider
            label={recall.enabled ? '검색 결과' : '직접 선택'}
            value={recall.limit}
            min={1}
            max={10}
            display={`최대 ${recall.limit}턴`}
            detail={
              !recall.enabled ? '이번 응답만' : older > 0 ? rangeLabel(older, older) + ' 중' : '해당 턴 없음'
            }
            change={(limit) => edit({ recall: { ...recall, limit } })}
          />
        )}
        <Slider
          label="검색 감도"
          value={sensitivity}
          max={100}
          display={sensitivity + '%'}
          description="sp-sensitivity-hint"
          disabled={paused || !recall.enabled}
          change={(sensitivity) => edit({ sensitivity })}
        />
        <small id="sp-sensitivity-hint">
          감도를 높이면 더 많은 기억을 찾지만 관련 없는 내용도 섞일 수 있습니다. 낮추면 더 적은 기억을
          찾습니다.
        </small>
      </div>
      <small>
        입력 한도에 따라 실제 포함량은 줄어들 수 있습니다.
        {!runsLocally(model) && ' 외부 모델에 전송하면 비용이 늘 수 있습니다.'}
      </small>
    </>
  )
}
