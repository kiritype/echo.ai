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
import type { ProgramAction, ProgramInfo, UpdateState } from '../../shared/programTypes.ts'
import { request, errorText } from '../shared/api/api.ts'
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
        if (generation.current === id) report({ action, message: errorText(e) })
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
      return '새 업데이트가 없습니다.'
    case 'none':
      return '공개된 정식 버전이 없습니다.'
    case 'error':
      return update.message
    case 'available':
      return '새 버전 ' + update.tag + ' · ' + (update.size / 1e6).toFixed(1) + ' MB'
    case 'ready':
      return update.tag + ' ZIP 검증 완료 · 종료 후 새 폴더에 압축을 풀어 주세요.'
    case 'downloading':
      return 'Windows ZIP 다운로드 중 · ' + update.percent + '%'
    case 'checking':
      return 'GitHub에서 확인하고 있습니다.'
    case 'cancelling':
      return '다운로드를 취소하고 있습니다.'
  }
}

function UpdateActions() {
  const { info, busy, run } = useContext(Program)!
  const update = info?.desktop
  if (!update)
    return (
      <a className="secondary" target="_blank" rel="noreferrer" href={repo + '/releases/latest'}>
        <RefreshCw size={16} />
        GitHub에서 업데이트 확인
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
              ZIP 받기
            </>
          ) : next === 'cancel' ? (
            <>
              <X size={16} />
              다운로드 취소
            </>
          ) : next === 'open-download' ? (
            <>
              <FolderOpen size={16} />
              폴더 열기
            </>
          ) : (
            <>
              <RefreshCw size={16} />
              업데이트 확인
            </>
          )}
        </button>
        {(state === 'available' || state === 'ready') && (
          <button className="program-recheck" disabled={busy} onClick={() => run('check')}>
            다시 확인
          </button>
        )}
      </div>
    </div>
  )
}

function Links({ close }: { close?: () => void }) {
  const { status } = useSecurity()
  const items = [
    ['사용 설명서', manualHref(status), BookOpen],
    ['GitHub', repo, CodeXml],
    ['Discord', discord, MessageCircle],
    ['오류 제보 및 제안', repo + '/issues/new/choose', Bug],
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
        aria-label="앱 메뉴"
        aria-expanded={open}
        title={notice ? '앱 메뉴 · 새 버전이 있습니다' : '앱 메뉴'}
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
          {error && <small role="alert">{error}</small>}
          <button
            onClick={() => {
              setOpen(false)
              openUsage()
            }}
          >
            <ChartColumn size={16} />
            사용 통계
          </button>
          <button
            onClick={() => {
              setOpen(false)
              openSettings()
            }}
          >
            <MonitorCog size={16} />
            프로그램 설정
          </button>
          <hr />
          <Links close={() => setOpen(false)} />
          {logout && (
            <>
              <hr />
              <button className="remote-logout" title="이 기기 연결 해제" onClick={logout}>
                <LogOut size={16} /> 로그아웃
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
        <h1>프로그램 설정</h1>
      </div>
      <section className="panel stack">
        <div className="row program-heading">
          <img src="/echo.svg" alt="" />
          <strong>Echo AI</strong>
          <small>
            v{version}
            {info && (desktop ? ' · Windows x64' : ' · 소스 실행')}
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
            시작할 때 자동 확인
          </label>
        ) : (
          <small>자동 확인과 ZIP 다운로드는 Windows 실행 파일에서 사용할 수 있습니다.</small>
        )}
        <UpdateActions />
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
      </section>
      {info && (
        <section className="stack">
          <h3>데이터 저장 위치</h3>
          <div className="ai-line">
            <code>{info.folder}</code>
            {desktop && (
              <button className="secondary" disabled={busy} onClick={() => run('open-data')}>
                <FolderOpen size={16} />
                데이터 폴더 열기
              </button>
            )}
          </div>
          <p className="hint">
            {desktop
              ? '탭을 닫아도 Echo는 계속 실행됩니다. 백업하려면 작업이 끝난 뒤 트레이의 Echo AI 아이콘을 오른쪽 클릭해 ‘종료’를 선택하고 이 폴더 전체를 복사하세요.'
              : '백업하려면 진행 중인 작업이 끝난 뒤 Echo를 종료하고 이 폴더 전체를 복사하세요.'}
          </p>
        </section>
      )}
      <section className="stack">
        <h3>도움말 및 지원</h3>
        <div className="ai-line program-links">
          <Links />
        </div>
        <small>Echo AI · MIT 라이선스</small>
      </section>
    </div>
  )
}
