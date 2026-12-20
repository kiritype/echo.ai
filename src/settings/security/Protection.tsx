import { useState } from 'react'
import { ArrowRight, Check, Clock3, KeyRound, LockKeyhole, Monitor, ShieldCheck } from 'lucide-react'
import type { SecurityConfig, SecurityMode, SecurityStatus } from '../../../shared/securityTypes.ts'
import { errorText } from '../../shared/api/api.ts'

export const protections = {
  windows: {
    title: '개인 PC',
    icon: Monitor,
    detail: 'Windows 계정으로 API 키를 보호합니다. 별도 비밀번호 없이 열립니다.',
  },
  password: {
    title: '비밀번호로 보호',
    icon: LockKeyhole,
    detail: '열 때마다 비밀번호를 입력합니다. 대화와 작품, 이미지도 암호화합니다.',
  },
  session: {
    title: '키를 이번 실행에서만 사용',
    icon: Clock3,
    detail: '서버 종료 시 API 키가 사라집니다. 대화와 작품은 암호화 없이 저장됩니다.',
  },
} as const
const modes = Object.keys(protections) as SecurityMode[]

type FormProps = {
  status: SecurityStatus
  busy: boolean
  submit: (value: SecurityConfig) => Promise<void>
}

export function ProtectionForm({ status, busy, submit }: FormProps) {
  const initial = status.state === 'setup'
  const [mode, select] = useState<SecurityMode>(
    initial ? (status.windows ? 'windows' : 'session') : status.mode,
  )
  const [remember, setRemember] = useState(initial || status.mode === 'session' || status.rememberKeys)
  const [encrypted, setEncrypted] = useState(status.encryptData)
  const [idleMinutes, setMinutes] = useState(status.mode === 'password' ? status.idleMinutes : 15)
  const [lockOnWindows, setWindows] = useState(
    status.mode === 'password' ? status.lockOnWindows : status.windows,
  )
  const [current, setCurrent] = useState('')
  const [password, setPassword] = useState('')
  const [repeat, setRepeat] = useState('')
  const [error, report] = useState('')
  const master = mode === 'password'
  const wasProtected = !initial && status.mode === 'password'
  const encryptData = master || (mode === 'windows' && encrypted)
  const rememberKeys = mode !== 'session' && remember
  const decrypt = status.encryptData && !encryptData
  const migrate =
    status.hasData && (encryptData !== status.encryptData || (encryptData && mode !== status.mode))
  const change =
    initial ||
    status.mode !== mode ||
    encryptData !== status.encryptData ||
    rememberKeys !== status.rememberKeys ||
    (master && (password || idleMinutes !== status.idleMinutes || lockOnWindows !== status.lockOnWindows))

  async function save() {
    if (!change || busy) return
    if (master && password !== repeat) return report('비밀번호가 일치하지 않습니다.')
    if (master && (!wasProtected || password) && password.trim().length < 10)
      return report('비밀번호를 앞뒤 공백 없이 10자 이상 입력하세요.')
    if (
      decrypt &&
      !confirm('암호화를 해제하면 작품·대화·이미지와 관리 중인 백업이 평문으로 저장됩니다. 계속할까요?')
    )
      return
    if (
      !initial &&
      status.rememberKeys &&
      !rememberKeys &&
      status.storedKeys > 0 &&
      !confirm('저장된 인증 정보를 지우고 다음 실행부터 키를 다시 입력할까요?')
    )
      return
    report('')
    try {
      await submit({
        mode,
        encryptData,
        rememberKeys,
        idleMinutes: master ? idleMinutes : 0,
        lockOnWindows: master && status.windows && lockOnWindows,
        ...(wasProtected && { currentPassword: current }),
        ...(master && password && { password }),
      })
    } catch (e) {
      report(errorText(e))
      setCurrent('')
    }
  }

  return (
    <form
      className="stack"
      autoComplete="off"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <fieldset className="stack secure-fields" disabled={busy}>
        <div className="secure-options" role="radiogroup" aria-label="보호 방식">
          {modes.map((key) => {
            if (key === 'windows' && !status.windows) return null
            const { title, icon: Icon, detail } = protections[key]
            return (
              <label key={key} className={'secure-choice' + (mode === key ? ' selected' : '')}>
                <input
                  type="radio"
                  name="mode"
                  value={key}
                  checked={key === mode}
                  aria-label={title}
                  onChange={() => {
                    select(key)
                    setPassword('')
                    setRepeat('')
                    report('')
                  }}
                />
                <span className="secure-icon">
                  <Icon size={20} />
                </span>
                <span>
                  <b>{title}</b>
                  {initial && key === 'windows' && <span className="secure-label">추천</span>}
                  <small>{detail}</small>
                </span>
              </label>
            )
          })}
        </div>

        {wasProtected && (
          <label className="field">
            현재 비밀번호
            <input
              type="password"
              autoComplete="current-password"
              value={current}
              required
              maxLength={256}
              onChange={(e) => setCurrent(e.target.value)}
            />
          </label>
        )}
        {master && (
          <>
            <div className="fields">
              <label className="field">
                {wasProtected ? '새 비밀번호' : '비밀번호'}
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder={wasProtected ? '비우면 기존 비밀번호 유지' : '10자 이상'}
                  required={!wasProtected}
                  minLength={10}
                  maxLength={256}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
              <label className="field">
                {wasProtected ? '새 비밀번호 확인' : '비밀번호 확인'}
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="다시 입력"
                  required={!wasProtected || !!password}
                  maxLength={256}
                  value={repeat}
                  onChange={(e) => setRepeat(e.target.value)}
                />
              </label>
            </div>
            <p className="ai-caution">
              비밀번호를 잊으면 암호화한 자료를 복구할 수 없습니다. 안전한 곳에 별도로 보관하세요.
            </p>
            <div className="ai-line">
              <label className="secure-idle">
                자동 잠금
                <select value={idleMinutes} onChange={(e) => setMinutes(Number(e.target.value))}>
                  {[0, 5, 15, 30, 60].map((minutes) => (
                    <option value={minutes} key={minutes}>
                      {minutes ? minutes + '분 후' : '사용 안 함'}
                    </option>
                  ))}
                </select>
              </label>
              {status.windows && (
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={lockOnWindows}
                    onChange={(e) => setWindows(e.target.checked)}
                  />
                  Windows 잠금 시 함께 잠금 (실행 파일)
                </label>
              )}
            </div>
            <small>잠기면 열려 있던 화면이 닫히고 저장하지 않은 변경과 입력 중인 글이 사라집니다.</small>
          </>
        )}
        {mode !== 'session' && (
          <div className="secure-checks">
            <label className="ai-check">
              <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} />
              <KeyRound size={15} /> API 키 암호화 저장
            </label>
            {!remember && <small>서버를 다시 실행하면 키를 다시 입력하거나 승인하세요.</small>}
            {mode === 'windows' && (
              <>
                <label className="ai-check">
                  <input
                    type="checkbox"
                    checked={encrypted}
                    onChange={(e) => setEncrypted(e.target.checked)}
                  />
                  <ShieldCheck size={15} /> 작품·대화·이미지와 앱 백업 암호화
                </label>
                <small>
                  암호화한 자료는 이 PC의 현재 Windows 계정에서 열 수 있습니다. 같은 계정을 함께 쓴다면
                  비밀번호로 보호하세요.
                </small>
              </>
            )}
          </div>
        )}
        {decrypt && (
          <p className="ai-caution">
            적용하면 데이터 암호화가 해제됩니다. 기존 대화와 이미지, 앱 백업도 일반 파일로 저장됩니다.
          </p>
        )}
        {migrate && encryptData && (
          <p className="ai-caution">
            기존 자료가 많으면 암호화에 시간이 걸립니다. 완료 전까지 Echo를 종료하지 마세요. 따로 복사한
            백업과 내보낸 ZIP은 직접 보호해야 합니다.
          </p>
        )}
        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}
        <button type="submit" className="primary" disabled={!change}>
          {busy ? '적용 중…' : initial ? '계속하기' : '변경 사항 적용'}
          {initial ? <ArrowRight size={17} /> : <Check size={17} />}
        </button>
      </fieldset>
    </form>
  )
}
