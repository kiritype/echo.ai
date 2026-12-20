import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, rmSync, writeFileSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { ProgramAction, UpdateState } from '../../shared/programTypes.ts'
import { checkRelease, downloadRelease, ReleaseError, type Release } from './releases.ts'

// Paths come from Echo.exe and the verified update, never from an HTTP request.
async function openFolder(folder: string) {
  const system = process.env.SystemRoot
  const message = '폴더를 열 수 없습니다. 파일 탐색기에서 경로를 확인해 주세요.'
  if (
    process.platform !== 'win32' ||
    !system ||
    !/^[a-z]:\\windows$/i.test(system) ||
    !/^[a-z]:\\/i.test(folder)
  )
    throw Error(message)
  try {
    const explorer = spawn(join(system, 'explorer.exe'), [folder], {
      stdio: 'ignore',
    })
    await once(explorer, 'spawn')
    explorer.unref()
  } catch {
    throw Error(message)
  }
}

// The launcher and the unlocked application share one in-flight operation.
// Only the launcher's private pipe accepts the line-oriented protocol.
export function createUpdater(version: string, directory: string, request: typeof fetch = fetch) {
  const disabled = join(dirname(directory), 'disable-update-check')
  let status: UpdateState = { state: 'idle' }
  let release: Release | undefined
  let active: { controller: AbortController; done: Promise<void> } | undefined

  function fail(error: unknown) {
    const reason =
      error instanceof ReleaseError
        ? error.message
        : status.state === 'checking'
          ? 'GitHub에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.'
          : 'ZIP을 받지 못했습니다. 연결과 디스크 여유 공간을 확인해 주세요.'
    status = { state: 'error', message: reason }
  }

  async function check(signal: AbortSignal) {
    status = { state: 'checking' }
    release = undefined
    try {
      const result = await checkRelease(version, request, signal)
      if (typeof result === 'string') status = { state: result }
      else {
        release = result
        status = { state: 'available', tag: result.tag, size: result.size }
      }
    } catch (error) {
      fail(error)
    } finally {
      active = undefined
    }
  }

  async function save(target: Release, signal: AbortSignal) {
    status = { state: 'downloading', percent: 0 }
    try {
      const file = await downloadRelease(
        target,
        directory,
        (percent) => {
          if (!signal.aborted) status = { state: 'downloading', percent }
        },
        signal,
        request,
      )
      status = { state: 'ready', tag: target.tag, file: basename(file) }
    } catch (error) {
      if (signal.aborted) status = { state: 'available', tag: target.tag, size: target.size }
      else fail(error)
    } finally {
      active = undefined
    }
  }

  function update(line: string) {
    if (!active && line === 'update-check') {
      const controller = new AbortController()
      active = { controller, done: check(controller.signal) }
    } else if (!active && line === 'update-download' && release && status.state === 'available') {
      const controller = new AbortController()
      active = { controller, done: save(release, controller.signal) }
    } else if (line === 'update-cancel' && active && status.state === 'downloading') {
      status = { state: 'cancelling' }
      active.controller.abort()
    }
  }

  return {
    get downloading() {
      return status.state === 'downloading'
    },
    async program(root: string, action?: ProgramAction) {
      if (action === 'open-data') await openFolder(root)
      else if (action === 'open-download') {
        if (status.state !== 'ready' || !existsSync(join(directory, status.file)))
          throw Error('저장한 ZIP이 없습니다. 다시 확인을 눌러 새로 받아 주세요.')
        await openFolder(directory)
      } else if (action === 'automatic-on' || action === 'automatic-off') {
        try {
          if (action === 'automatic-on') rmSync(disabled, { force: true })
          else if (!existsSync(disabled)) writeFileSync(disabled, '', { flag: 'wx' })
        } catch {
          throw Error('자동 확인 설정을 저장하지 못했습니다. 폴더 권한을 확인해 주세요.')
        }
      } else if (action) update('update-' + action)
      return { ...status, automatic: !existsSync(disabled) }
    },
    command(line: string) {
      // Only the tray requests a startup check. The browser can always check manually.
      if (line === 'update-start') {
        if (status.state === 'idle' && !existsSync(disabled)) update('update-check')
      } else update(line)
      switch (status.state) {
        case 'available':
          return [status.state, status.tag, status.size].join('\t')
        case 'downloading':
          return [status.state, status.percent].join('\t')
        case 'ready':
          return [status.state, status.tag, status.file].join('\t')
        case 'error':
          return [status.state, status.message].join('\t')
        default:
          return status.state
      }
    },
    close() {
      active?.controller.abort()
      return active?.done
    },
  }
}
