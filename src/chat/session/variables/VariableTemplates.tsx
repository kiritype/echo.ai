import { useRef } from 'react'
import {
  displayVariables,
  variablePrompt,
  type SessionVariables,
} from '../../../../shared/chat/sessionVariables.ts'
import { locale, t } from '../../../i18n/index.ts'
import { Disclosure } from '../SessionControls.tsx'

type Props = {
  config: SessionVariables
  valid: boolean
  change: (patch: Partial<SessionVariables>) => void
}

function Template({ config, change, valid, field }: Props & { field: 'inputTemplate' | 'outputTemplate' }) {
  const input = useRef<HTMLTextAreaElement>(null)
  const text = config[field] ?? ''
  function insert(key: string) {
    const el = input.current
    if (!el) return
    const start = el.selectionStart
    const slot = '{{variables::' + key + '}}'
    const next = text.slice(0, start) + slot + text.slice(el.selectionEnd)
    if (next.length > 2000) return
    change({ [field]: next })
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(start + slot.length, start + slot.length)
    })
  }
  return (
    <>
      <label>
        {t(`variables.${field}`)}
        <textarea
          rows={3}
          maxLength={2000}
          ref={input}
          value={text}
          onChange={(e) => change({ [field]: e.target.value || undefined })}
        />
      </label>
      <div className="sv-actions">
        {config.variables.map((v) => (
          <button
            type="button"
            key={v.id}
            aria-label={t('variables.insert', v.label || v.key)}
            title={'{{variables::' + v.key + '}}'}
            disabled={field === 'inputTemplate' && v.delivery === 'local'}
            onClick={() => insert(v.key)}
          >
            + {v.label || v.key}
          </button>
        ))}
      </div>
      {text && valid && (
        <small className="sv-text">
          {t('variables.preview')} · {displayVariables(text, config)}
        </small>
      )}
    </>
  )
}

export function VariableTemplates(props: Props & { characterName: (id: string) => string | undefined }) {
  const prompt =
    props.valid && props.config.variables.length
      ? variablePrompt(props.config, '00000000-0000-0000-0000-000000000000', props.characterName)
      : ''
  const tokens = Math.ceil(new TextEncoder().encode(prompt).length / 3)
  return (
    <>
      <Disclosure title={t('variables.templates')}>
        <small>{t('variables.templatesHint')}</small>
        <Template {...props} field="inputTemplate" />
        <Template {...props} field="outputTemplate" />
      </Disclosure>
      {props.valid && (
        <Disclosure
          title={t('variables.request')}
          value={t('chat.tokenEstimateSuffix', tokens.toLocaleString(locale()))}
        >
          <small>{t('variables.requestHint')}</small>
          <small className="sv-text">{prompt || t('variables.emptyRequest')}</small>
        </Disclosure>
      )}
    </>
  )
}
