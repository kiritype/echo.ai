import { useRef, useState } from 'react'
import { Check, ShieldCheck } from 'lucide-react'
import { QRCodeSVG } from 'qrcode.react'
import type { OtpEnrollment, RemoteAuthRequest, RemoteStatus } from '../../../shared/remote.ts'

type Props = {
  view: RemoteStatus
  enrollment?: OtpEnrollment
  pending: boolean
  run: (action: RemoteAuthRequest) => void
}

function Registration({ uri, pending, run }: Pick<Props, 'pending' | 'run'> & { uri: string }) {
  const [code, setCode] = useState('')
  const input = useRef<HTMLInputElement>(null)
  return (
    <form
      className="remote-pair remote-registration"
      onSubmit={(event) => {
        event.preventDefault()
        if (pending || code.length !== 6) return
        run({ action: 'confirm', code })
        setCode('')
        input.current?.focus()
      }}
    >
      <QRCodeSVG title="Google OTP 등록용 QR 코드" size={196} marginSize={4} level="M" value={uri} />
      <div className="remote-instructions">
        <strong>Google OTP 등록</strong>
        <small>
          휴대폰의 Google Authenticator에서 ＋ → QR 코드 스캔을 선택하세요. 5분 안에 Echo AI의 6자리 코드를
          아래에 입력하세요.
        </small>
        <small>
          이 QR 코드는 다른 사람에게 보여 주지 마세요. 등록하면 연결된 브라우저가 모두 로그아웃됩니다.
        </small>
        <input
          ref={input}
          type="text"
          inputMode="numeric"
          autoComplete="one-time-code"
          aria-label="등록 확인 코드 6자리"
          placeholder="등록 확인 코드 6자리"
          value={code}
          readOnly={pending}
          onChange={(event) => setCode(event.target.value.replace(/\D/g, '').slice(0, 6))}
          required
        />
        <div className="ai-line">
          <button className="primary" type="submit" disabled={pending || code.length !== 6}>
            <Check size={15} /> 등록 확인
          </button>
          <button
            className="secondary"
            type="button"
            disabled={pending}
            onClick={() => run({ action: 'cancel' })}
          >
            취소
          </button>
        </div>
      </div>
    </form>
  )
}

export function RemoteAuth({ view, enrollment, pending, run }: Props) {
  function disable() {
    const prompt = view.authError
      ? 'Google OTP 등록과 외부 접속 자동 시작 설정을 초기화할까요?'
      : 'Google OTP 등록을 해제할까요? 연결된 브라우저가 모두 로그아웃됩니다. 다음에는 PC의 QR 코드나 8자리 연결 코드로 접속하세요.'
    if (confirm(prompt)) run({ action: 'disable' })
  }
  if (view.authError)
    return (
      <div className="ai-line">
        <p role="alert" className="error">
          {view.authError}
        </p>
        <button type="button" className="secondary" disabled={pending} onClick={disable}>
          인증 설정 초기화
        </button>
      </div>
    )
  if (!view.canProtect)
    return (
      <small>
        Google OTP와 외부 접속 자동 시작을 사용하려면 위의 보호 방식 변경에서 개인 PC 또는 비밀번호 보호를
        선택하세요.
      </small>
    )
  return (
    <>
      <div className="remote-options">
        <label className="ai-check">
          <input
            id="remote-auto-start"
            type="checkbox"
            checked={view.autoStart}
            disabled={pending}
            onChange={(event) => run({ action: 'auto-start', enabled: event.target.checked })}
          />
          외부 접속 자동 시작
        </label>
        <small>
          다음에 Echo를 실행할 때부터 적용됩니다. 비밀번호로 보호 중이면 잠금 해제 후 연결합니다. 외부 접속을
          직접 끄면 자동 시작도 해제됩니다.
        </small>
      </div>
      {enrollment ? (
        <Registration uri={enrollment.uri} pending={pending} run={run} />
      ) : (
        <div className="ai-line remote-auth">
          <div>
            <strong role="status">{view.otpEnabled ? 'Google OTP 사용 중' : '휴대폰에서 로그인'}</strong>
            <small>
              {view.otpEnabled
                ? '휴대폰에서 같은 Tailscale 계정으로 연결하고 Echo 주소를 열어 Google OTP 6자리를 입력하세요. 등록에 쓴 코드는 다음 코드로 바뀔 때까지 기다리세요.'
                : 'Google OTP를 등록하면 PC에서 연결 코드를 받지 않고도 휴대폰의 6자리 코드로 접속할 수 있습니다.'}
            </small>
          </div>
          {view.otpEnabled ? (
            <button type="button" className="secondary" disabled={pending} onClick={disable}>
              OTP 등록 해제
            </button>
          ) : (
            <button
              type="button"
              className="secondary"
              disabled={pending}
              onClick={() => run({ action: 'begin' })}
            >
              <ShieldCheck size={15} /> Google OTP 등록
            </button>
          )}
        </div>
      )}
    </>
  )
}
