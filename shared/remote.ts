// Only returned to an unlocked local session. Never put pairing information in the library or logs.
export type RemoteStatus = {
  state: 'off' | 'starting' | 'approval' | 'ready' | 'failed'
  origin?: string
  approvalUrl?: string
  error?: string
  code?: string
  expiresAt?: number
  connected: number
  otpEnabled: boolean
  autoStart: boolean
  canProtect: boolean
  authError?: string
}

export type RemoteAction = 'start' | 'stop' | 'pair' | 'revoke'

// Only the immediate local enrollment response contains the secret.
export type OtpEnrollment = { uri: string; expiresAt: number }
export type RemoteAuthRequest =
  | { action: 'begin' | 'cancel' | 'disable' }
  | { action: 'confirm'; code: string }
  | { action: 'auto-start'; enabled: boolean }
