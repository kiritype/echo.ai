import { t } from '../i18n/index.ts'
import { useState } from 'react'
import type { Bot, Catalog as State, RoomSelection, VaultItem } from '../../shared/types.ts'
import { useWork } from './useWork.tsx'
import { RoomSetup } from '../vault/VaultCopies.tsx'

export type NewChat = { initial?: string; source?: Pick<VaultItem, 'kind' | 'id'> }

export function StartRoom({
  library,
  initial,
  source,
  create,
}: NewChat & {
  library: State
  create: (bot: Bot, selection: RoomSelection) => Promise<void>
}) {
  const [selected, choose] = useState(initial ?? library.bots[0]?.id)
  const card = library.bots.find((b) => b.id === selected)
  const { work, pending, refreshError, refreshing } = useWork(card, 'start')
  if (!library.bots.length) return <div className="empty">{t('library.createStoryFirst')}</div>
  return (
    <div className="stack start-room">
      <label className="field">
        {t('library.story')}
        <select value={card?.id ?? ''} onChange={(e) => choose(e.target.value)}>
          {!card && (
            <option value="" disabled>
              {t('library.selectionMissing')}
            </option>
          )}
          {library.bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>
      </label>
      {refreshError}
      {pending ||
        (work && (
          <RoomSetup
            refreshing={refreshing}
            key={work.id}
            bot={work}
            source={source}
            contextSize={library.settings.contextSize}
            create={(selection) => create(work, { ...selection, workUpdated: work.updated })}
          />
        ))}
    </div>
  )
}
