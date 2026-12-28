import { t, localizeMessage } from '../i18n/index.ts'
import { RouteLink } from '../shared/ui/RouteLink.tsx'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  BookOpen,
  ChartColumn,
  Bug,
  CodeXml,
  Download,
  Ellipsis,
  ExternalLink,
  FolderOpen,
  LogOut,
  MessageCircle,
  MonitorCog,
  RefreshCw,
  X,
} from 'lucide-react'
import { version } from '../../package.json'
import { LanguagePicker } from '../i18n/LanguagePicker.tsx'
import type { ProgramAction, ProgramInfo, UpdateState } from '../../shared/programTypes.ts'
import { request, errorSource } from '../shared/api/api.ts'
import { manualHref, useSecurity } from '../settings/security/Security.tsx'

const repo = 'https://github.com/kiritype/echo.ai'
const invite = import.meta.env.VITE_DISCORD_INVITE
const discord =
  typeof invite === 'string' && /^https:\/\/(?:discord\.gg\/|discord\.com\/invite\/)[\w-]+\/?$/.test(invite)
    ? invite
    : ''
const endpoint = 'security/program'

type Controls = {
  info?: ProgramInfo
  error: string
  busy: boolean
  run: (action?: ProgramAction) => void
}
const Program = createContext<Controls | null>(null)

// Poll only the local launcher state. GitHub is contacted by Echo.exe at
// startup (if enabled) or on an explicit request, never by a render.
export function ProgramProvider({ children }: { children: ReactNode }) {
  const {
    status: { demo },
  } = useSecurity()
  const [info, setInfo] = useState<ProgramInfo>()
  const [failure, report] = useState<{ action?: ProgramAction; message: string }>()
  const [pending, setPending] = useState<ProgramAction>()
  const generation = useRef(0)
  const changing = useRef(false)
  const run = useCallback(
    async (action?: ProgramAction) => {
      if (demo || changing.current) return
      if (action) {
        changing.current = true
        setPending(action)
        report(undefined)
      }
      const id = ++generation.current
      try {
        const view = await request<ProgramInfo>(endpoint, action ? { action } : undefined)
        if (generation.current === id) {
          setInfo(view)
          report((last) => (last?.action ? last : undefined))
        }
      } catch (e) {
        if (generation.current === id) report({ action, message: errorSource(e) })
      } finally {
        if (action) {
          changing.current = false
          setPending(undefined)
        }
      }
    },
    [demo],
  )

  useEffect(() => {
    void run()
  }, [run])
  const state = info?.desktop?.state
  useEffect(() => {
    if (!state) return
    const active = state === 'checking' || state === 'downloading' || state === 'cancelling'
    const refresh = () => {
      if (!document.hidden) void run()
    }
    const timer = window.setInterval(refresh, active ? 750 : 5000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', refresh)
      document.removeEventListener('visibilitychange', refresh)
    }
  }, [state, run])
  const view =
    info?.desktop && (pending === 'automatic-on' || pending === 'automatic-off')
      ? { ...info, desktop: { ...info.desktop, automatic: pending === 'automatic-on' } }
      : info
  return (
    <Program.Provider value={{ info: view, error: failure?.message ?? '', busy: !!pending, run }}>
      {children}
    </Program.Provider>
  )
}

function description(update: UpdateState) {
  switch (update.state) {
    case 'idle':
      return ''
    case 'current':
      return t('program.upToDate')
    case 'none':
      return t('program.noStableRelease')
    case 'error':
      return localizeMessage(update.message)
    case 'available':
      return t('program.newVersionPrefix') + update.tag + ' · ' + (update.size / 1e6).toFixed(1) + ' MB'
    case 'ready':
      return update.tag + t('program.archiveVerifiedSuffix')
    case 'downloading':
      return t('program.downloadingArchivePrefix') + update.percent + '%'
    case 'checking':
      return t('program.checkingGithub')
    case 'cancelling':
      return t('program.cancellingDownload')
  }
}

function UpdateActions() {
  const { info, busy, run } = useContext(Program)!
  const update = info?.desktop
  if (!update)
    return (
      <a className="secondary" target="_blank" rel="noreferrer" href={repo + '/releases/latest'}>
        <RefreshCw size={16} />
        {t('program.checkGithub')}
        <ExternalLink size={13} />
      </a>
    )
  const { state } = update
  const next =
    state === 'available'
      ? 'download'
      : state === 'downloading'
        ? 'cancel'
        : state === 'ready'
          ? 'open-download'
          : 'check'
  const text = description(update)
  return (
    <div className="program-update">
      {text && <small role="status">{text}</small>}
      <div className="row">
        <button
          className={next === 'download' ? 'primary' : 'secondary'}
          disabled={busy || state === 'checking' || state === 'cancelling'}
          onClick={() => run(next)}
        >
          {next === 'download' ? (
            <>
              <Download size={16} />
              {t('program.downloadZip')}
            </>
          ) : next === 'cancel' ? (
            <>
              <X size={16} />
              {t('program.cancelDownload')}
            </>
          ) : next === 'open-download' ? (
            <>
              <FolderOpen size={16} />
              {t('program.openFolder')}
            </>
          ) : (
            <>
              <RefreshCw size={16} />
              {t('program.checkForUpdates')}
            </>
          )}
        </button>
        {(state === 'available' || state === 'ready') && (
          <button className="program-recheck" disabled={busy} onClick={() => run('check')}>
            {t('program.checkAgain')}
          </button>
        )}
      </div>
    </div>
  )
}

function Links({ close }: { close?: () => void }) {
  const { status } = useSecurity()
  const items = [
    [t('program.userGuide'), manualHref(status), BookOpen],
    ['GitHub', repo, CodeXml],
    ['Discord', discord, MessageCircle],
    [t('program.reportIssue'), repo + '/issues/new/choose', Bug],
  ] as const
  return items.map(
    ([label, url, Icon]) =>
      url && (
        <a key={label} href={url} target="_blank" rel="noreferrer" onClick={close}>
          <Icon size={16} />
          {label}
          <ExternalLink size={13} />
        </a>
      ),
  )
}

export function AppMenu({
  openSettings,
  openUsage,
  logout,
}: {
  openSettings: () => void
  openUsage: () => void
  logout?: () => void
}) {
  const { info, run, error } = useContext(Program)!
  const [open, setOpen] = useState(false)
  const area = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const state = info?.desktop?.state
  const notice = state === 'available' || state === 'ready'
  useEffect(() => {
    if (!open) return
    const outside = (event: Event) => {
      if (!area.current?.contains(event.target as Node)) setOpen(false)
    }
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation()
        setOpen(false)
        trigger.current?.focus()
      }
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    document.addEventListener('keydown', escape)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
      document.removeEventListener('keydown', escape)
    }
  }, [open])
  return (
    <div className="app-menu" ref={area}>
      <button
        className={'icon' + (open ? ' active' : '')}
        ref={trigger}
        aria-label={t('app.menu')}
        aria-expanded={open}
        title={notice ? t('app.updateMenu') : t('app.menu')}
        onClick={() => {
          if (!open) run()
          setOpen(!open)
        }}
      >
        <Ellipsis size={21} />
        {notice && <i className="update-dot" />}
      </button>
      {open && (
        <div className="program-popover" role="group" aria-label="Echo AI">
          <div className="row program-heading">
            <img src="/echo.svg" alt="" />
            <strong>Echo AI</strong>
            <small>v{version}</small>
          </div>
          <UpdateActions />
          {error && <small role="alert">{localizeMessage(error)}</small>}
          <RouteLink
            to="usage"
            activate={() => {
              setOpen(false)
              openUsage()
            }}
          >
            <ChartColumn size={16} />
            {t('usage.title')}
          </RouteLink>
          <RouteLink
            to="settings/program"
            activate={() => {
              setOpen(false)
              openSettings()
            }}
          >
            <MonitorCog size={16} />
            {t('program.title')}
          </RouteLink>
          <hr />
          <Links close={() => setOpen(false)} />
          {logout && (
            <>
              <hr />
              <button className="remote-logout" title={t('program.disconnectDevice')} onClick={logout}>
                <LogOut size={16} /> {t('app.logout')}
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}

export function ProgramSettings() {
  const { info, busy, error, run } = useContext(Program)!
  const desktop = info?.desktop
  return (
    <div className="ai-page program-page stack">
      <div className="ai-line ai-title">
        <h1>{t('program.title')}</h1>
      </div>
      <section className="panel stack">
        <LanguagePicker />
        <small>{t('program.languageScope')}</small>
      </section>
      <section className="panel stack">
        <div className="row program-heading">
          <img src="/echo.svg" alt="" />
          <strong>Echo AI</strong>
          <small>
            v{version}
            {info && (desktop ? ' · Windows x64' : t('program.sourceBuildSuffix'))}
          </small>
        </div>
        {desktop ? (
          <label className="row">
            <input
              type="checkbox"
              checked={desktop.automatic}
              disabled={busy}
              onChange={(e) => run(e.target.checked ? 'automatic-on' : 'automatic-off')}
            />
            {t('program.checkAtStartup')}
          </label>
        ) : (
          <small>{t('program.windowsUpdateHint')}</small>
        )}
        <UpdateActions />
        {error && (
          <p className="error" role="alert">
            {localizeMessage(error)}
          </p>
        )}
      </section>
      {info && (
        <section className="stack">
          <h3>{t('program.dataLocation')}</h3>
          <div className="ai-line">
            <code>{info.folder}</code>
            {desktop && (
              <button className="secondary" disabled={busy} onClick={() => run('open-data')}>
                <FolderOpen size={16} />
                {t('program.openDataFolder')}
              </button>
            )}
          </div>
          <p className="hint">{desktop ? t('program.windowsBackupHint') : t('program.backupHint')}</p>
        </section>
      )}
      <section className="stack">
        <h3>{t('program.support')}</h3>
        <div className="ai-line program-links">
          <Links />
        </div>
        <small>{t('program.license')}</small>
      </section>
    </div>
  )
}
