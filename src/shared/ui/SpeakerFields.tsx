import { t } from '../../i18n/index.ts'
import { useState } from 'react'
import { invalidAliases, isSpeakerFormat, speakerFormats } from '../../../shared/chat/speakers.ts'

export function SpeakerAliases({ value, change }: { value?: string[]; change: (aliases: string[]) => void }) {
  const invalid = invalidAliases(value)
  return (
    <label className="field">
      {t('library.speakerAliases')}
      <textarea
        rows={2}
        placeholder={t('library.speakerAliasesExample')}
        value={value?.join('\n') ?? ''}
        aria-invalid={invalid}
        onChange={(e) => change(e.target.value.split('\n'))}
      />
      {invalid ? (
        <small className="error">{t('library.aliasLimit')}</small>
      ) : (
        <small>{t('library.speakerAliasesHint')}</small>
      )}
    </label>
  )
}

export function SpeakerFormat({
  value,
  change,
  room,
  workFormat,
}: {
  value?: string
  change: (format?: string) => void
  room?: boolean
  workFormat?: string
}) {
  const [typing, customize] = useState(false)
  const inherit = room && value === undefined
  const custom = !inherit && (typing || (value && !speakerFormats.some((f) => f === value)))
  const selection = inherit ? 'inherit' : custom ? 'custom' : (value ?? '')
  const format = inherit ? workFormat : value
  const invalid = !!format && !isSpeakerFormat(format)
  return (
    <div className="field">
      <label className="field">
        {t('chat.characterBubbles')}
        <select
          value={selection}
          onChange={(e) => {
            const selected = e.target.value
            customize(selected === 'custom')
            change(selected === 'inherit' ? undefined : selected === 'custom' ? '【NPC】' : selected)
          }}
        >
          {room && <option value="inherit">{t('chat.followStorySettings')}</option>}
          <option value="">{t('common.turnOff')}</option>
          {speakerFormats.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
          <option value="custom">{t('common.customInput')}</option>
        </select>
      </label>
      {custom && (
        <input
          aria-label={t('chat.dialoguePattern')}
          aria-invalid={invalid}
          value={value ?? ''}
          maxLength={64}
          placeholder={t('chat.dialoguePatternExample')}
          onChange={(e) => change(e.target.value)}
        />
      )}
      {invalid ? (
        <small className="error">{t('library.speakerPatternHint')}</small>
      ) : (
        <small>
          {inherit && t('chat.storySettingPrefix')}
          {format
            ? format.replace('NPC', t('chat.sampleSpeaker')) + t('chat.sampleDialogueSuffix')
            : t('common.off')}
          <br />
          {t('chat.dialoguePatternHint')}
        </small>
      )}
    </div>
  )
}
