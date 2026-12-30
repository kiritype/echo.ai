import { t } from '../../i18n/index.ts'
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
import { ScopeBadge } from './ScopeBadge.tsx'
import { Toggle } from './SessionControls.tsx'
import type { SessionEditor } from './sessionTypes.ts'
import './ReadingSettings.css'

type StepProps = {
  target?: string
  label: string
  min: number
  max: number
  step: number
  value: number
  display: string
  change: (value: number) => void
}

function StepControl({ target, label, min, max, step, value, display, change }: StepProps) {
  function move(delta: number) {
    const next = Math.round((value + delta) * 100) / 100
    change(Math.max(min, Math.min(max, next)))
  }
  return (
    <div className="reading-row" role="group" aria-label={label} data-scope-target={target}>
      <span>{label}</span>
      <output aria-label={label}>{display}</output>
      <button
        type="button"
        aria-label={t('session.reading.decrease', label)}
        disabled={value <= min}
        onClick={() => move(-step)}
      >
        <Minus size={17} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={t('session.reading.increase', label)}
        disabled={value >= max}
        onClick={() => move(step)}
      >
        <Plus size={17} aria-hidden="true" />
      </button>
    </div>
  )
}

const swatches = (): { key: ReadingColor; label: string; quotes?: string }[] => [
  { key: 'text', label: t('session.reading.bodyText') },
  { key: 'dialogue', label: t('session.reading.highlightDialogue'), quotes: '“ ”' },
  { key: 'thought', label: t('chat.thought'), quotes: '‘ ’' },
]

const spacingLabels = () => [
  t('session.spacing.tightest'),
  t('session.spacing.veryTight'),
  t('session.spacing.tight'),
  t('session.spacing.slightlyTight'),
  t('common.medium'),
  t('session.spacing.slightlyWide'),
  t('session.spacing.wide'),
  t('session.spacing.veryWide'),
  t('session.spacing.widest'),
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
  const changed = !prefs.dialogue || swatches().some(({ key }) => textColors?.[key])
  function setColor(key: ReadingColor, color?: string) {
    const next = { ...textColors }
    if (color) next[key] = color.toUpperCase()
    else delete next[key]
    edit({ dialogue: true, textColors: next })
  }
  return (
    <div className="reading-settings" style={readingStyle(prefs) as CSSProperties}>
      <h3>
        <Type size={15} aria-hidden="true" />
        {t('session.reading.textSettings')}
        <ScopeBadge />
      </h3>
      <div className="sp-card reading-controls">
        <label className="reading-row">
          {t('session.reading.font')}
          <select
            value={prefs.fontFamily ?? 'pretendard'}
            onChange={(e) => edit({ fontFamily: e.target.value as Prefs['fontFamily'] })}
          >
            <option value="pretendard">Pretendard</option>
            <option value="system">{t('session.reading.systemFont')}</option>
            <option value="serif">{t('session.reading.serifFont')}</option>
          </select>
        </label>
        <StepControl
          target="reading"
          label={t('session.reading.fontSize')}
          min={12}
          max={24}
          step={1}
          value={fontSize}
          display={fontSize + 'px'}
          change={(fontSize) => edit({ fontSize })}
        />
        <StepControl
          label={t('session.reading.lineSpacing')}
          min={1.4}
          max={2.6}
          step={0.05}
          value={lineHeight}
          display={lineHeight.toFixed(2)}
          change={(lineHeight) => edit({ lineHeight })}
        />
        <StepControl
          label={t('session.reading.paragraphSpacing')}
          min={0.4}
          max={2}
          step={0.2}
          value={paragraphSpacing}
          display={spacingLabels()[Math.round((paragraphSpacing - 0.4) / 0.2)]}
          change={(paragraphSpacing) => edit({ paragraphSpacing })}
        />
      </div>
      <div className="reading-colors-heading">
        <h3>
          <Baseline size={15} aria-hidden="true" />
          {t('session.reading.colorSettings')}
        </h3>
        <button
          type="button"
          aria-label={t('session.reading.resetColors')}
          disabled={!changed}
          onClick={() => edit({ dialogue: true, textColors: {} })}
        >
          <RotateCcw size={14} aria-hidden="true" />
          {t('session.reading.reset')}
        </button>
      </div>
      <div className="sp-card reading-controls">
        {swatches().map(({ key, label, quotes }) => {
          const auto = !textColors?.text && (key === 'text' || !prefs.dialogue)
          const value = readingColor(prefs, key, dark)
          return (
            <div className="reading-color" key={key}>
              <label title={label + ' · ' + (auto ? t('session.cache.automatic') : value)}>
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
                    aria-label={t('session.reading.colorFor', label)}
                    value={value}
                    onChange={(e) => setColor(key, e.target.value)}
                  />
                </span>
              </label>
              {textColors?.[key] && (
                <button
                  type="button"
                  aria-label={t('session.reading.resetColorFor', label)}
                  title={t('session.reading.resetColorFor', label)}
                  onClick={() => setColor(key)}
                >
                  <RotateCcw size={14} aria-hidden="true" />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <Toggle
        label={t('session.reading.messageImages')}
        hint={t('session.reading.messageImagesHint')}
        target="showMessageImages"
        source="room"
        checked={prefs.showMessageImages !== false}
        change={(showMessageImages) => edit({ showMessageImages })}
      />
      <div className="sp-card" data-scope-target="speakerFormat">
        <ScopeBadge source={prefs.speakerFormat == null ? 'work' : 'room'} />
        <SpeakerFormat
          room
          workFormat={workFormat}
          value={prefs.speakerFormat}
          change={(speakerFormat) => edit({ speakerFormat })}
        />
      </div>
      <section className="reading-preview" aria-label={t('common.preview')}>
        <h3>{t('common.preview')}</h3>
        <div className="reading-preview-body" style={{ fontSize, lineHeight }}>
          <p className="echo-rich-thought">{t('session.sample.thought')}</p>
          <p>
            {t('session.sample.subject')}
            <em className="echo-rich-narration">{t('session.sample.adverb')}</em>
            {t('session.sample.action')}
          </p>
          <p className="echo-rich-dialogue">{t('session.sample.dialogue')}</p>
        </div>
      </section>
    </div>
  )
}
