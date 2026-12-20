import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

// Use the inbox .NET Framework for both the source server and the packaged app.
// Both byte arrays stay on private pipes. Never interpolate data into PowerShell.
function dpapi(operation: 'Protect' | 'Unprotect', data: Buffer): Buffer {
  const root = process.env.SystemRoot
  if (process.platform !== 'win32' || !root || !/^[a-z]:\\windows$/i.test(root))
    throw Error('이 시스템에서 Windows 사용자 보호 기능을 찾을 수 없습니다.')
  const system = join(root, 'System32')
  const program = join(system, 'WindowsPowerShell', 'v1.0', 'powershell.exe')
  const script = `
$ErrorActionPreference = 'Stop'
[void][Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')
$stream = [IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($stream)
$entropy = [Text.Encoding]::UTF8.GetBytes('echo.ai/dpapi/v1')
$result = [Security.Cryptography.ProtectedData]::${operation}($stream.ToArray(), $entropy, [Security.Cryptography.DataProtectionScope]::CurrentUser)
[Console]::OpenStandardOutput().Write($result, 0, $result.Length)
`
  const result = spawnSync(program, ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
    cwd: system,
    windowsHide: true,
    timeout: 15_000,
    env: { SystemRoot: root, windir: root, PATH: system },
    input: data,
    stdio: ['pipe', 'pipe', 'ignore'],
  })
  if (result.error || result.status !== 0 || !result.stdout?.length) {
    throw Error(
      operation === 'Protect'
        ? '현재 계정에서 Windows 사용자 보호를 적용하지 못했습니다. Windows PowerShell과 계정 설정을 확인하세요.'
        : '보호된 키를 열 수 없습니다. 처음 저장한 Windows 계정과 PC를 확인하세요.',
    )
  }
  return result.stdout
}

export function protectWindows(data: Buffer): Buffer {
  return dpapi('Protect', data)
}

export function unprotectWindows(data: Buffer): Buffer {
  return dpapi('Unprotect', data)
}
