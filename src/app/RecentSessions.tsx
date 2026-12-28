import { useState } from 'react'
import type { Catalog } from '../../shared/types.ts'
import type { Job } from '../../shared/jobs.ts'
import { t } from '../i18n/index.ts'
import { Recent } from '../library/Library.tsx'

export function RecentSessions({
  library,
  current,
  jobs,
  chat,
}: {
  library: Catalog
  current: string
  jobs: Job[]
  chat: (id: string) => void
}) {
  const [same, setSame] = useState(false)
  const works = new Map(library.bots.map((bot) => [bot.id, bot]))
  const botId = library.rooms.find((r) => r.id === current)?.botId
  const active = new Map(jobs.map((job) => [job.roomId, job]))
  return (
    <section className="recent-sessions" aria-label={t('navigation.recentChats')}>
      <div className="row">
        <strong>{t('library.recentSessions')}</strong>
        <span className="spacer" />
        <button aria-pressed={!same} onClick={() => setSame(false)}>
          {t('nav.allWorks')}
        </button>
        <button aria-pressed={same} onClick={() => setSame(true)}>
          {t('nav.thisWork')}
        </button>
      </div>
      <div className="recent-list">
        {library.rooms.map((r) => {
          const bot = works.get(r.botId)
          return (
            bot &&
            (!same || r.botId === botId) && (
              <Recent
                key={r.id}
                room={r}
                bot={bot}
                current={r.id === current}
                job={active.get(r.id)}
                select={() => chat(r.id)}
              />
            )
          )
        })}
      </div>
    </section>
  )
}
