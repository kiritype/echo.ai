import { t } from '../i18n/index.ts'
import { useState } from 'react'
import type { Bot, Catalog as State, RoomSelection, VaultItem } from '../../shared/types.ts'
import { useWork } from './useWork.tsx'
import { RoomSetup } from '../vault/VaultCopies.tsx'

export type NewChat = { initial?: string; fixed?: boolean; source?: Pick<VaultItem, 'kind' | 'id'> }

export function StartRoom({
  library,
  initial,
  fixed,
  source,
  create,
}: NewChat & {
  library: State
  create: (bot: Bot, selection: RoomSelection) => Promise<void>
}) {
  const [selected, choose] = useState(fixed ? initial : initial || library.bots[0]?.id)
  const [locked, lock] = useState(false)
  const card = library.bots.find((b) => b.id === selected)
  const { work, pending, refreshError, refreshing } = useWork(card, 'start')
  if (fixed && !card) return <p role="alert">{t('library.storyUnavailable')}</p>
  if (!library.bots.length) return <div className="empty">{t('library.createStoryFirst')}</div>
  return (
    <div className="stack start-room" data-fixed={fixed || undefined}>
      {!fixed && (
        <label className="field">
          {t('library.story')}
          <select disabled={locked} value={card?.id ?? ''} onChange={(e) => choose(e.target.value)}>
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
      )}
      {refreshError}
      {pending ||
        (work && (
          <RoomSetup
            refreshing={refreshing}
            key={work.id}
            lockWork={lock}
            bot={work}
            source={source}
            contextSize={library.settings.contextSize}
            create={(selection) => create(work, { ...selection, workUpdated: work.updated })}
          />
        ))}
    </div>
  )
}
