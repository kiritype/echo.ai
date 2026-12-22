import { useEffect, useState } from 'react'
import { ArrowRight, Database, KeyRound, LockKeyhole, RefreshCw, ShieldCheck } from 'lucide-react'
import type { UsageEntry } from '../../../shared/securityTypes.ts'
import { providers, type Provider } from '../../../shared/types.ts'
import { errorText, request } from '../../shared/api/api.ts'
import { Modal } from '../../shared/ui/Modal.tsx'
import { ProtectionForm, protections } from './Protection.tsx'
import { RemoteAccess } from './RemoteAccess.tsx'
import { useSecurity } from './Security.tsx'

const roleLabel = { chat: '대화', memory: '기억·관계', models: '모델 목록', credits: '잔액 조회', scene: '이미지 프롬프트' }
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
})

function UsageHistory() {
  const [entries, setEntries] = useState<UsageEntry[]>()
  const [error, report] = useState('')
  const [revision, refresh] = useState(0)
  useEffect(() => {
    let live = true
    request<{ entries: UsageEntry[] }>('security/usage')
      .then((result) => {
        if (live) setEntries(result.entries)
      })
      .catch((e) => {
        if (live) report(errorText(e))
      })
    return () => {
      live = false
    }
  }, [revision])
  return (
    <section className="stack ai-card">
      <div className="ai-line">
        <h2>외부 API 사용 내역</h2>
        <span className="spacer" />
        <button
          type="button"
          className="secondary"
          onClick={() => {
            setEntries(undefined)
            report('')
            refresh(revision + 1)
          }}
        >
          <RefreshCw size={15} /> 새로고침
        </button>
      </div>
      <small>
        이 목록에는 최근 요청 100건까지 표시하며 잠그거나 종료하면 지워집니다. 대화 내용과 API 키는 기록하지
        않습니다. 토큰 영수증은 채팅방에 따로 저장됩니다. 요금은 제공자에서 확인하세요.
      </small>
      {error ? (
        <p className="error" role="alert">
          {error}
        </p>
      ) : !entries?.length ? (
        <div role="status" className="ai-quiet">
          {entries ? '표시할 외부 요청이 없습니다.' : '사용 내역을 불러오는 중…'}
        </div>
      ) : (
        <ul className="secure-history">
          {entries.map(({ provider, model, at, role }, index) => (
            <li key={index}>
              <div>
                <strong>
                  {Object.hasOwn(providers, provider) ? providers[provider as Provider] : provider}
                </strong>
                {model && <small>{model}</small>}
              </div>
              <span className="ai-tag neutral">{roleLabel[role]}</span>
              <small>{dateFormat.format(at)}</small>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

type Props = { dirty: boolean; pending: boolean; connections: () => void }

export function SecurityPanel({ dirty, pending, connections }: Props) {
  const { status, busy, change } = useSecurity()
  const [editing, edit] = useState(false)
  const [revision, refresh] = useState(0)
  const [error, report] = useState('')
  const [message, notify] = useState('')
  const protectedMode = status.mode === 'password'
  const { title, icon: Icon } = protections[status.mode]
  const blocked = dirty || pending || busy
  async function forget() {
    if (
      !confirm(
        'Echo에서 사용 중인 API 키와 저장한 키를 모두 지울까요? 제공자 계정에 발급된 키는 계속 유효합니다.',
      )
    )
      return
    report('')
    notify('')
    try {
      await change('forget')
      notify('Echo의 인증 정보를 지웠습니다. 다음 요청 전 필요한 키를 다시 등록하세요.')
    } catch (e) {
      report(errorText(e))
    }
  }
  if (status.remote) return null
  return (
    <div className="ai-page stack secure-panel">
      <div className="ai-line ai-title">
        <h1>보안 및 개인정보</h1>
      </div>
      {status.demo ? (
        <p className="hint">촬영용 환경에서는 보안 설정을 사용할 수 없습니다.</p>
      ) : (
        <>
          {status.hasLegacy && (
            <p className="ai-caution" role="alert">
              데이터 폴더에 암호화하지 않은 이전 파일이 남아 있습니다. 새 자료를 확인한 후 원본과 별도 백업을
              안전하게 보관하세요.
            </p>
          )}
          {(dirty || pending) && (
            <p className="ai-caution" role="status">
              {dirty
                ? '다른 설정에서 작업 중인 변경을 저장하거나 되돌린 뒤 보호 방식과 저장된 키를 변경하세요.'
                : '진행 중인 작업이 끝나면 보호 방식과 저장된 키를 변경할 수 있습니다.'}
            </p>
          )}
          <section className="stack ai-card">
            <div className="ai-line">
              <Icon size={20} />
              <h2>{title}</h2>
              <span className="spacer" />
              <button
                type="button"
                className="secondary"
                disabled={blocked}
                onClick={() => {
                  report('')
                  notify('')
                  edit(true)
                }}
              >
                {protectedMode ? '비밀번호 및 잠금 변경' : '보호 방식 변경'}
              </button>
            </div>
            <div className="secure-item">
              <LockKeyhole size={17} />
              <div>
                <strong>앱 잠금</strong>
                <small>
                  {protectedMode
                    ? (status.idleMinutes ? '자동 잠금 ' + status.idleMinutes + '분' : '자동 잠금 꺼짐') +
                      (status.lockOnWindows ? ' · Windows 잠금 연동 (실행 파일)' : '')
                    : '비밀번호로 보호하면 수동 잠금과 자동 잠금을 사용할 수 있습니다.'}
                </small>
              </div>
              <span className={'ai-tag' + (protectedMode ? '' : ' neutral')}>
                {protectedMode ? '비밀번호' : '꺼짐'}
              </span>
            </div>
            <div className="secure-item">
              <Database size={17} />
              <div>
                <strong>로컬 데이터</strong>
                <small>작품, 대화, 기억, 이미지와 앱에서 만든 백업</small>
              </div>
              <span className={'ai-tag' + (status.encryptData ? '' : ' neutral')}>
                {status.encryptData ? '암호화' : '평문'}
              </span>
            </div>
            {status.encryptData && (
              <small>
                내보낸 ZIP과 직접 복사한 이전 백업은 별도로 보호하세요. 채팅 입력 초안은 새로고침하거나 앱을
                잠그면 지워집니다.
              </small>
            )}
          </section>
          <RemoteAccess key={revision} />
          <section className="stack ai-card">
            <div className="ai-line">
              <KeyRound size={19} />
              <h2>API 키 보관</h2>
              <span className={'ai-tag' + (status.rememberKeys ? '' : ' neutral')}>
                {status.rememberKeys ? '암호화 저장' : '이번 실행만'}
              </span>
            </div>
            <p className="hint">
              {status.rememberKeys
                ? '키 ' + status.storedKeys + '개를 암호화해 보관 중입니다.'
                : '탭을 닫아도 키는 유지됩니다. 서버를 종료하면 사라집니다.'}{' '}
              연결별 키는 연결 관리에서 지울 수 있습니다. 발급을 취소하려면 제공자 계정에서도 삭제하세요.
            </p>
            <div className="ai-line">
              <button className="secondary" type="button" onClick={connections}>
                연결 관리 <ArrowRight size={15} />
              </button>
              <button className="secondary" type="button" disabled={blocked} onClick={forget}>
                모든 키 지우기
              </button>
            </div>
          </section>
          {error && (
            <p className="error" role="alert">
              {error}
            </p>
          )}
          {message && (
            <p className="hint ai-line" role="status">
              <ShieldCheck size={16} />
              {message}
            </p>
          )}
          <UsageHistory />
          {editing && (
            <Modal title="보호 방식 변경" close={() => !busy && edit(false)}>
              <ProtectionForm
                status={status}
                busy={blocked}
                submit={async (config) => {
                  await change('configure', config)
                  refresh((value) => value + 1)
                  edit(false)
                  notify('보안 설정을 적용했습니다.')
                }}
              />
            </Modal>
          )}
        </>
      )}
    </div>
  )
}
