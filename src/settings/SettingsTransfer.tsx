import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { ArrowLeftRight, Download, FileUp } from 'lucide-react'
import { cacheModels } from '../../shared/models/modelCatalog.ts'
import type { Bot, Prefs, Settings } from '../../shared/types.ts'
import { intervalLabel } from '../chat/memory/memorySchedule.ts'
import { downloadJSON } from '../shared/api/files.ts'
import { Modal } from '../shared/ui/Modal.tsx'
import {
  globalPatch,
  globalValues,
  parseSettingsFile,
  roomPatch,
  roomValues,
  selectValues,
  settingsFileLimit,
  writeSettingsFile,
  type SettingKey,
  type SettingsValues,
} from './settingsFile.ts'
import './SettingsTransfer.css'

type Target = { settings: Settings; disabled?: boolean } & (
  | {
      scope: 'global'
      catalogs: Parameters<typeof cacheModels>[1]
      edit: (patch: ReturnType<typeof globalPatch>) => void
    }
  | { scope: 'room'; prefs: Prefs; work?: Bot['roomDefaults']; edit: (patch: Partial<Prefs>) => void }
)
type Group = [string, [SettingKey, string, string?][]]
const globalFields: Group[] = [
  [
    '대화 생성',
    [
      ['contextSize', '입력 한도', '토큰'],
      ['maxTokens', '총 출력 한도', '토큰'],
      ['temperature', '온도'],
    ],
  ],
  [
    '기억·관계',
    [
      ['memorySize', '기억 입력 한도', '토큰'],
      ['memoryMaxTokens', '기억 총 출력 한도', '토큰'],
      ['memoryTemperature', '기억 온도'],
      ['interval', '갱신 주기'],
    ],
  ],
  [
    '비용 표시',
    [
      ['currency', '표시 통화'],
      ['exchangeRate', '환율', '원'],
      ['extraPercent', '추가 비용률', '%'],
    ],
  ],
  ['실험실', [['namesakes', '동명이인 구분']]],
]
const roomFields: Group[] = [
  [
    '입출력',
    [
      ['inputLimit', '입력 한도', '토큰'],
      ['maxTokens', '총 출력 한도', '토큰'],
      ['temperature', '온도'],
      ['loreBudget', '로어북 예산', '자'],
    ],
  ],
  [
    '기억·관계',
    [
      ['memoryInterval', '갱신 주기'],
      ['historyTurns', '최근 대화 원문', '턴'],
      ['chunkTurns', '이전 청크 전문', '턴'],
      ['recallEnabled', '이전 청크 자동 검색'],
      ['recallLimit', '검색 결과 상한', '턴'],
      ['sensitivity', '검색 감도', '%'],
      ['searchMode', '검색 방식'],
      ['recallBudget', '검색 결과 입력 한도', '토큰'],
      ['factLimit', '추가로 보낼 장기 사실', '개'],
      ['summaryLength', '턴당 요약 길이', '자'],
    ],
  ],
  [
    '읽기',
    [
      ['fontFamily', '글꼴'],
      ['fontSize', '글자 크기', 'px'],
      ['lineHeight', '줄 간격'],
      ['paragraphSpacing', '문단 간격', 'em'],
      ['dialogue', '대사 강조'],
      ['textColor', '기본 텍스트 색'],
      ['dialogueColor', '대사 색'],
      ['thoughtColor', '속마음 색'],
      ['speakerFormat', '인물별 말풍선 형식'],
    ],
  ],
]
const names = new Map([
  ['pretendard', '프리텐다드'],
  ['system', '시스템'],
  ['serif', '명조'],
  ['keyword', '키워드'],
  ['hybrid', '키워드+의미'],
])
const modes = [
  ['export', '내보내기'],
  ['import', '가져오기'],
  ['reset', '기본값 복원'],
] as const
type Mode = (typeof modes)[number][0]

function label(settings: Settings, key: SettingKey, value: SettingsValues[SettingKey], unit = '') {
  if (value === undefined) return key === 'inputLimit' ? '다른 모델에 지정됨' : '대화 모델 공유'
  if (value === null) {
    if (key === 'inputLimit') return '전체 따르기 · ' + settings.contextSize.toLocaleString('ko-KR') + '토큰'
    if (key === 'memoryInterval') return '전체 따르기 · ' + intervalLabel(settings.interval)
    if (key === 'speakerFormat') return '작품 따르기'
    return '테마 기본색'
  }
  if (typeof value === 'boolean') return value ? '켜짐' : '꺼짐'
  if (typeof value === 'number') {
    if (key === 'interval' || key === 'memoryInterval') return intervalLabel(value)
    return value.toLocaleString('ko-KR') + unit
  }
  return names.get(value) ?? (value || '꺼짐')
}

function Selection({
  title,
  keys,
  selected,
  change,
}: {
  title: string
  keys: SettingKey[]
  selected: SettingKey[]
  change: (keys: SettingKey[]) => void
}) {
  const count = keys.filter((key) => selected.includes(key)).length
  return (
    <label className="transfer-group">
      <input
        type="checkbox"
        checked={count === keys.length}
        ref={(input) => {
          if (input) input.indeterminate = count > 0 && count < keys.length
        }}
        onChange={(e) =>
          change(
            e.target.checked
              ? [...new Set([...selected, ...keys])]
              : selected.filter((key) => !keys.includes(key)),
          )
        }
      />
      {title}
      <small>
        {count} / {keys.length}
      </small>
    </label>
  )
}

function TransferBody({ target, mode, close }: { target: Target; mode: Mode; close: () => void }) {
  const { scope, settings } = target
  const file = useRef<HTMLInputElement>(null)
  const [imported, setImported] = useState<SettingsValues>()
  const [selected, change] = useState<SettingKey[]>([])
  const [reading, setReading] = useState(false)
  const [error, report] = useState('')
  const values = (reset: boolean) =>
    target.scope === 'global'
      ? globalValues(settings, reset)
      : roomValues(settings, target.prefs, target.work, reset)
  const current = values(false)
  const candidate = mode === 'import' ? (imported ?? {}) : mode === 'reset' ? values(true) : current
  const groups = scope === 'global' ? globalFields : roomFields
  const available = groups
    .flatMap(([, rows]) => rows.map(([key]) => key))
    .filter((key) => candidate[key] !== undefined)
  const keys = available.filter((key) => selected.includes(key))
  const exporting = mode === 'export'
  const changes = keys.filter((key) => candidate[key] !== current[key]).length

  async function load(source: File) {
    report('')
    setImported(undefined)
    change([])
    setReading(true)
    try {
      if (source.size > settingsFileLimit) throw new Error('64KB 이하의 설정 파일을 선택하세요.')
      const parsed = parseSettingsFile(scope, await source.text())
      setImported(parsed)
      change(Object.keys(parsed) as SettingKey[])
    } catch (err) {
      report(err instanceof Error ? err.message : '설정 파일을 읽지 못했습니다.')
    } finally {
      setReading(false)
    }
  }

  let apply: (() => void) | undefined
  let warning = error
  if (keys.length) {
    try {
      const selection = selectValues(candidate, keys)
      if (exporting) {
        const json = writeSettingsFile(scope, selection)
        apply = () => downloadJSON('echo', scope + '-settings', json)
      } else if (target.scope === 'global') {
        const modelCatalog = cacheModels(settings, target.catalogs)
        const patch = globalPatch({ ...settings, modelCatalog }, selection)
        apply = () => target.edit(patch)
      } else {
        const patch = roomPatch(settings, target.prefs, selection)
        apply = () => target.edit(patch)
      }
    } catch (err) {
      warning = err instanceof Error ? err.message : '선택한 항목을 확인하세요.'
    }
  }

  return (
    <>
      <p className="hint">
        {exporting
          ? '현재 편집 중인 값에서 체크한 항목만 JSON으로 저장합니다. 연결·인증·보안 설정과 개인 자료는 포함하지 않습니다.'
          : mode === 'import'
            ? '같은 종류의 설정 파일을 선택하세요. 이 기기의 연결과 보안 설정은 유지됩니다.'
            : scope === 'global'
              ? '선택한 값만 배포 초기값으로 복원합니다. 모델 연결은 유지됩니다.'
              : '이 작품에서 새 방을 만들 때의 값으로 복원합니다. 전체 따르기는 방별 지정을 해제합니다.'}
        {scope === 'global' && !settings.separate && ' 기억 모델을 공유하면 대화 출력과 온도를 함께 씁니다.'}
        {mode === 'import' && scope === 'room' && ' 방별 입력 한도는 현재 대화 모델에 지정합니다.'}
      </p>
      {mode === 'import' && (
        <>
          <input
            ref={file}
            type="file"
            hidden
            accept=".json,application/json"
            onChange={(e) => {
              const source = e.target.files?.[0]
              e.target.value = ''
              if (source) void load(source)
            }}
          />
          <button
            type="button"
            className="secondary"
            disabled={reading}
            onClick={() => file.current?.click()}
          >
            <FileUp size={16} />
            {reading ? '읽는 중…' : imported ? '다른 JSON 파일 선택' : 'JSON 파일 선택'}
          </button>
        </>
      )}
      {available.length > 0 && (
        <>
          <div className="row">
            <Selection title="전체 선택" keys={available} selected={keys} change={change} />
            <span className="spacer" />
            <small>{exporting ? '현재 값' : '현재 값 → 적용할 값'}</small>
          </div>
          <div className="transfer-list">
            {groups.map(([title, rows]) => {
              const availableRows = rows.filter(([key]) => available.includes(key))
              return (
                availableRows.length > 0 && (
                  <section key={title} aria-label={title}>
                    <Selection
                      title={title}
                      keys={availableRows.map(([key]) => key)}
                      selected={keys}
                      change={change}
                    />
                    {availableRows.map(([key, title, unit]) => (
                      <label className="transfer-row" key={key}>
                        <input
                          type="checkbox"
                          checked={keys.includes(key)}
                          onChange={(e) =>
                            change(e.target.checked ? [...keys, key] : keys.filter((id) => id !== key))
                          }
                        />
                        <span>{title}</span>
                        <span>
                          {label(settings, key, current[key], unit)}
                          {!exporting &&
                            (current[key] === candidate[key] ? (
                              ' · 동일'
                            ) : (
                              <strong> → {label(settings, key, candidate[key], unit)}</strong>
                            ))}
                        </span>
                      </label>
                    ))}
                  </section>
                )
              )
            })}
          </div>
          {!exporting && (
            <small role="status">
              {changes}개 변경 예정 · 초안에 반영한 뒤 {scope === 'global' ? '설정 적용' : '저장'}을 눌러야
              저장됩니다.
            </small>
          )}
        </>
      )}
      {warning && (
        <p className="error" role="alert">
          {warning}
        </p>
      )}
      <div className="actions">
        <button type="button" className="secondary" onClick={close}>
          취소
        </button>
        <button
          type="button"
          className="primary"
          disabled={!apply || target.disabled || (!exporting && changes === 0)}
          onClick={() => {
            if (apply) {
              apply()
              close()
            }
          }}
        >
          {exporting && <Download size={16} />}
          {exporting ? 'JSON 내보내기' : '초안에 반영'}
        </button>
      </div>
    </>
  )
}

export function SettingsTransfer(target: Target) {
  const [mode, setMode] = useState<Mode>()
  const close = () => setMode(undefined)
  return (
    <>
      <button
        type="button"
        className="secondary transfer-open"
        disabled={target.disabled}
        onClick={() => setMode('export')}
      >
        <ArrowLeftRight size={16} />
        설정 가져오기·내보내기·복원
      </button>
      {mode &&
        createPortal(
          <Modal
            title={target.scope === 'global' ? '전체 설정 관리' : '채팅방 설정 관리'}
            width={580}
            close={close}
          >
            <div className="settings-transfer">
              <div className="tabs" role="group" aria-label="설정 관리 방식">
                {modes.map(([id, title]) => (
                  <button
                    type="button"
                    key={id}
                    className={mode === id ? 'active' : ''}
                    aria-pressed={mode === id}
                    onClick={() => setMode(id)}
                  >
                    {title}
                  </button>
                ))}
              </div>
              <TransferBody key={mode} target={target} mode={mode} close={close} />
            </div>
          </Modal>,
          document.body,
        )}
    </>
  )
}
