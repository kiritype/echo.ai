export type SecurityMode = 'session' | 'windows' | 'password'

export type SecurityStatus = {
  state: 'ticket' | 'setup' | 'locked' | 'ready'
  windows: boolean
  bundledManual?: boolean
  mode: SecurityMode
  encryptData: boolean
  rememberKeys: boolean
  idleMinutes: number
  lockOnWindows: boolean
  hasData: boolean
  hasLegacy: boolean
  storedKeys: number
  demo?: boolean
  remote?: boolean
  otpEnabled?: boolean
}

export type SecurityConfig = Pick<
  SecurityStatus,
  'mode' | 'encryptData' | 'rememberKeys' | 'idleMinutes' | 'lockOnWindows'
> & {
  currentPassword?: string
  password?: string
}

export type UsageEntry = {
  at: number
  provider: string
  model: string
  role: 'chat' | 'memory' | 'models' | 'credits' | 'scene'
}
