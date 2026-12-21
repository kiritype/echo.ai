import { Baseline, Minus, Plus, RotateCcw, Type } from 'lucide-react'
import { useSyncExternalStore, type CSSProperties } from 'react'
import {
  defaultParagraphSpacing,
  readingColor,
  readingStyle,
  type ReadingColor,
} from '../../../shared/chat/reading.ts'
import type { Prefs } from '../../../shared/types.ts'
import { SpeakerFormat } from '../../shared/ui/SpeakerFields.tsx'
import type { SessionEditor } from './sessionTypes.ts'
import './ReadingSettings.css'

type StepProps = {
  label: string
  min: number
  max: number
  step: number
  value: number
  display: string
  change: (value: number) => void
}

function StepControl({ label, min, max, step, value, display, change }: StepProps) {
  function move(delta: number) {
    const next = Math.round((value + delta) * 100) / 100
    change(Math.max(min, Math.min(max, next)))
  }
  return (
    <div className="reading-row" role="group" aria-label={label}>
      <span>{label}</span>
      <output aria-label={label}>{display}</output>
      <button
        type="button"
        aria-label={label + ' 줄이기'}
        disabled={value <= min}
        onClick={() => move(-step)}
      >
        <Minus size={17} aria-hidden="true" />
      </button>
      <button type="button" aria-label={label + ' 늘리기'} disabled={value >= max} onClick={() => move(step)}>
        <Plus size={17} aria-hidden="true" />
      </button>
    </div>
  )
}

const swatches: { key: ReadingColor; label: string; quotes?: string }[] = [
  { key: 'text', label: '기본 텍스트' },
  { key: 'dialogue', label: '대사 강조', quotes: '“ ”' },
  { key: 'thought', label: '속마음', quotes: '‘ ’' },
]

const spacingLabels = [
  '가장 좁게',
  '아주 좁게',
  '좁게',
  '조금 좁게',
  '보통',
  '조금 넓게',
  '넓게',
  '아주 넓게',
  '가장 넓게',
]

// A pinned drawer can stay open when the user switches themes.
function watchTheme(refresh: () => void) {
  const observer = new MutationObserver(refresh)
  observer.observe(document.documentElement, {
    attributeFilter: ['data-theme'],
  })
  return () => observer.disconnect()
}

export function ReadingSettings({ prefs, edit, workFormat }: SessionEditor & { workFormat?: string }) {
  const { fontSize, lineHeight, paragraphSpacing = defaultParagraphSpacing, textColors } = prefs
  const dark = useSyncExternalStore(
    watchTheme,
    () => document.documentElement.dataset.theme === 'dark',
    () => false,
  )
  const changed = !prefs.dialogue || swatches.some(({ key }) => textColors?.[key])
  function setColor(key: ReadingColor, color?: string) {
    const next = { ...textColors }
    if (color) next[key] = color.toUpperCase()
    else delete next[key]
    edit({ dialogue: true, textColors: next })
  }
  return (
    <div className="reading-settings" style={readingStyle(prefs) as CSSProperties}>
      <h3>
        <Type size={15} aria-hidden="true" /> 텍스트 설정
      </h3>
      <div className="sp-card reading-controls">
        <label className="reading-row">
          글꼴
          <select
            value={prefs.fontFamily ?? 'pretendard'}
            onChange={(e) => edit({ fontFamily: e.target.value as Prefs['fontFamily'] })}
          >
            <option value="pretendard">Pretendard</option>
            <option value="system">시스템 기본</option>
            <option value="serif">명조체</option>
          </select>
        </label>
        <StepControl
          label="글자 크기"
          min={12}
          max={24}
          step={1}
          value={fontSize}
          display={fontSize + 'px'}
          change={(fontSize) => edit({ fontSize })}
        />
        <StepControl
          label="줄 간격"
          min={1.4}
          max={2.6}
          step={0.05}
          value={lineHeight}
          display={lineHeight.toFixed(2)}
          change={(lineHeight) => edit({ lineHeight })}
        />
        <StepControl
          label="문단 간격"
          min={0.4}
          max={2}
          step={0.2}
          value={paragraphSpacing}
          display={spacingLabels[Math.round((paragraphSpacing - 0.4) / 0.2)]}
          change={(paragraphSpacing) => edit({ paragraphSpacing })}
        />
      </div>
      <div className="reading-colors-heading">
        <h3>
          <Baseline size={15} aria-hidden="true" /> 색상 설정
        </h3>
        <button
          type="button"
          aria-label="색상 초기화"
          disabled={!changed}
          onClick={() => edit({ dialogue: true, textColors: {} })}
        >
          <RotateCcw size={14} aria-hidden="true" /> 초기화
        </button>
      </div>
      <div className="sp-card reading-controls">
        {swatches.map(({ key, label, quotes }) => {
          const auto = !textColors?.text && (key === 'text' || !prefs.dialogue)
          const value = readingColor(prefs, key, dark)
          return (
            <div className="reading-color" key={key}>
              <label title={label + ' · ' + (auto ? '자동' : value)}>
                <span>
                  {label}
                  {quotes && <span className="reading-quotes"> ({quotes})</span>}
                </span>
                <span
                  className="reading-swatch"
                  style={auto ? undefined : { background: 'var(--reading-' + key + ')' }}
                >
                  <input
                    type="color"
                    aria-label={label + ' 색상'}
                    value={value}
                    onChange={(e) => setColor(key, e.target.value)}
                  />
                </span>
              </label>
              {textColors?.[key] && (
                <button
                  type="button"
                  aria-label={label + ' 색상 초기화'}
                  title={label + ' 색상 초기화'}
                  onClick={() => setColor(key)}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="sp-card">
        <SpeakerFormat
          room
          workFormat={workFormat}
          value={prefs.speakerFormat}
          change={(speakerFormat) => edit({ speakerFormat })}
        />
      </div>
      <section className="reading-preview" aria-label="미리보기">
        <h3>미리보기</h3>
        <div className="reading-preview-body" style={{ fontSize, lineHeight }}>
          <p className="echo-rich-thought">‘벌써 비가 그쳤네.’</p>
          <p>
            그가 <em className="echo-rich-narration">살며시</em> 창을 열었다.
          </p>
          <p className="echo-rich-dialogue">“우리 조금 걸을까?”</p>
        </div>
      </section>
    </div>
  )
}
