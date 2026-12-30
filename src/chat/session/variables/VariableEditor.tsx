import { useState } from 'react'
import { SlidersHorizontal } from 'lucide-react'
import {
  variableIssue,
  type SessionVariable,
  type SessionVariables,
} from '../../../../shared/chat/sessionVariables.ts'
import { characterLabels } from '../../../../shared/characters/characterNames.ts'
import type { Bot } from '../../../../shared/types.ts'
import { t } from '../../../i18n/index.ts'
import { Disclosure } from '../SessionControls.tsx'
import { ScopeBadge } from '../ScopeBadge.tsx'
import type { RoomSettingsEditor } from '../sessionTypes.ts'
import { VariableFields } from './VariableFields.tsx'
import { VariableRules } from './VariableRules.tsx'
import { VariableTemplates } from './VariableTemplates.tsx'
import { VariableHistory } from './VariableHistory.tsx'
import { VariableLinks } from './VariableLinks.tsx'
import './variables.css'

export function VariableEditor({
  bot,
  room,
  prefs,
  edit,
  generating,
}: Pick<RoomSettingsEditor, 'room' | 'prefs' | 'edit'> & {
  bot: Bot
  generating?: boolean
}) {
  const [added, setAdded] = useState('')
  const config: SessionVariables = prefs.sessionVariables ?? { variables: [], rules: [], links: [] }
  const { variables, rules, links } = config
  const characters = characterLabels(bot.characters, prefs.userName)
  const issue = variableIssue(config)
  function change(patch: Partial<SessionVariables>) {
    const next = { ...config, ...patch }
    const local = new Set(next.variables.filter((v) => v.delivery === 'local').map((v) => v.id))
    if (local.size) {
      next.rules = next.rules.map((rule) =>
        rule.enabled && rule.effects.some((e) => local.has(e.variableId))
          ? { ...rule, enabled: false }
          : rule,
      )
    }
    edit({ sessionVariables: next })
  }
  function add(preset?: 'potion' | 'affinity') {
    const id = crypto.randomUUID()
    const base = preset ?? 'var'
    let key = base
    for (let n = 2; variables.some((v) => v.key === key); n++) key = base + '_' + n
    const person = bot.characters.find((c) => c.enabled !== false)
    const name = (person && characters.get(person.id)) || t('common.character')
    const v: SessionVariable = { id, key, kind: 'integer', label: '', initial: 0, value: 0 }
    if (preset === 'potion')
      Object.assign(v, {
        label: t('variables.potion'),
        unit: t('variables.potionUnit'),
        value: 3,
        initial: 3,
        min: 0,
        maxDelta: 1,
      })
    if (preset === 'affinity')
      Object.assign(v, {
        label: t('variables.affinityLabel', name).slice(0, 60),
        characterId: person?.id,
        value: 45,
        initial: 45,
        min: 0,
        max: 100,
        maxDelta: 5,
      })
    change({
      variables: [...variables, v],
      rules: preset
        ? [
            ...rules,
            {
              id: crypto.randomUUID(),
              enabled: false,
              event: preset === 'potion' ? t('variables.potionEvent') : t('variables.affinityEvent', name),
              effects: [{ variableId: id, delta: preset === 'potion' ? -1 : 5 }],
            },
          ]
        : rules,
    })
    setAdded(id)
  }
  const full = variables.length >= 64
  return (
    <fieldset
      className="sv-panel sp-card sp-stack"
      disabled={generating}
      data-scope-target="sessionVariables"
    >
      <div className="sp-label">
        <SlidersHorizontal size={15} /> {t('settings.labs.sessionVariables')} <ScopeBadge source="room" />
      </div>
      <small>{t('variables.hint')}</small>
      {variables.map((v) => {
        const keepRules = rules.filter((r) => !r.effects.some((e) => e.variableId === v.id))
        const keepLinks = links.filter((l) => !l.conditions.some((c) => c.variableId === v.id))
        function remove() {
          if (
            !confirm(
              t(
                'variables.remove',
                v.label || v.key,
                rules.length - keepRules.length,
                links.length - keepLinks.length,
              ),
            )
          )
            return
          const strip = (s?: string) =>
            s?.replaceAll('{{getvar::' + v.key + '}}', '').replaceAll('{{variables::' + v.key + '}}', '') ||
            undefined
          change({
            variables: variables.filter((item) => item.id !== v.id),
            rules: keepRules,
            links: keepLinks,
            inputTemplate: strip(config.inputTemplate),
            outputTemplate: strip(config.outputTemplate),
          })
        }
        const linked = keepRules.length !== rules.length || keepLinks.length !== links.length
        return (
          <Disclosure
            key={v.id}
            title={v.label || v.key || t('variables.label')}
            expanded={added === v.id}
            value={(Number.isNaN(v.value) ? '—' : String(v.value)) + (v.unit ?? '')}
          >
            <VariableFields
              variable={v}
              linked={linked}
              characters={characters}
              update={(patch) =>
                change({ variables: variables.map((item) => (item.id === v.id ? { ...v, ...patch } : item)) })
              }
              remove={remove}
            />
          </Disclosure>
        )
      })}
      <div className="sv-actions">
        <button type="button" disabled={full} onClick={() => add()}>
          + {t('common.add')}
        </button>
        <button type="button" disabled={full || rules.length >= 64} onClick={() => add('potion')}>
          {t('variables.item')}
        </button>
        <button type="button" disabled={full || rules.length >= 64} onClick={() => add('affinity')}>
          {t('variables.affinity')}
        </button>
      </div>
      <small>{t('variables.presetHint')}</small>
      <VariableRules variables={variables} rules={rules} change={(rules) => change({ rules })} />
      <VariableLinks
        variables={variables}
        lore={bot.lore}
        links={links}
        change={(links) => change({ links })}
      />
      {(variables.length > 0 || config.inputTemplate || config.outputTemplate) && (
        <VariableTemplates
          config={config}
          change={change}
          valid={!issue}
          characterName={(id) =>
            bot.characters.some((c) => c.id === id && c.enabled !== false) ? characters.get(id) : undefined
          }
        />
      )}
      {issue && (
        <div role="alert" className="error">
          {t(`variables.issue.${issue}`)}
        </div>
      )}
      <VariableHistory room={room} />
    </fieldset>
  )
}
