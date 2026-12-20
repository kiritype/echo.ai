import { useState } from 'react'
import type { Bot, Library as State, RoomSelection, VaultItem } from '../../shared/types.ts'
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
  const [selected, choose] = useState(initial ?? '')
  const work = library.bots.find((b) => b.id === selected) ?? library.bots[0]
  if (!work) return <div className="empty">먼저 대화 목록에서 작품을 만들거나 가져오세요.</div>
  return (
    <div className="stack start-room">
      <label className="field">
        작품
        <select value={work.id} onChange={(e) => choose(e.target.value)}>
          {library.bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.title}
            </option>
          ))}
        </select>
      </label>
      <RoomSetup
        key={work.id}
        bot={work}
        source={source}
        contextSize={library.settings.contextSize}
        create={(selection) => create(work, selection)}
      />
    </div>
  )
}
