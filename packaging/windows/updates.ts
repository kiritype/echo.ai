import { basename } from 'node:path'
import { checkRelease, downloadRelease, ReleaseError, type Release } from './releases.ts'

// Only the Windows launcher's private pipe can drive this state. Network work
// never holds up a session ticket, a lock notification or the local server.
export function createUpdater(version: string, directory: string, request: typeof fetch = fetch) {
  let state = 'idle'
  let release: Release | undefined
  let active: { controller: AbortController; done: Promise<void> } | undefined

  function fail(error: unknown) {
    const reason =
      error instanceof ReleaseError
        ? error.message
        : state === 'checking'
          ? 'GitHub에 연결하지 못했습니다. 인터넷 연결을 확인해 주세요.'
          : 'ZIP을 받지 못했습니다. 연결과 디스크 여유 공간을 확인해 주세요.'
    state = 'error\t' + reason
  }

  async function check(signal: AbortSignal) {
    state = 'checking'
    release = undefined
    try {
      const result = await checkRelease(version, request, signal)
      if (typeof result === 'string') state = result
      else {
        release = result
        state = `available\t${result.tag}\t${result.size}`
      }
    } catch (error) {
      fail(error)
    } finally {
      active = undefined
    }
  }

  async function save(target: Release, signal: AbortSignal) {
    state = 'downloading\t0'
    try {
      const file = await downloadRelease(
        target,
        directory,
        (percent) => {
          if (!signal.aborted) state = 'downloading\t' + percent
        },
        signal,
        request,
      )
      state = `ready\t${target.tag}\t${basename(file)}`
    } catch (error) {
      if (signal.aborted) state = `available\t${target.tag}\t${target.size}`
      else fail(error)
    } finally {
      active = undefined
    }
  }

  return {
    command(line: string) {
      if (!active && line === 'update-check') {
        const controller = new AbortController()
        active = { controller, done: check(controller.signal) }
      } else if (!active && line === 'update-download' && release && state.startsWith('available\t')) {
        const controller = new AbortController()
        active = { controller, done: save(release, controller.signal) }
      } else if (line === 'update-cancel' && active && state.startsWith('downloading\t')) {
        state = 'cancelling'
        active.controller.abort()
      }
      return state
    },
    close() {
      active?.controller.abort()
      return active?.done
    },
  }
}
