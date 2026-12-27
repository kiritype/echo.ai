import { t } from '../../i18n/index.ts'
import type { SecurityStatus } from '../../../shared/securityTypes.ts'
import { request } from '../../shared/api/api.ts'

// Only a response from the active check may reveal a previously hidden tab.
// Network loss and a revoked session have different effects on in-memory drafts.
export function createSessionCheck(remote: boolean) {
  let current: AbortController | undefined
  function cancel() {
    current?.abort()
    current = undefined
  }
  async function run(
    touch: boolean,
    accept: (view: SecurityStatus) => void,
    unavailable: (error: unknown) => void,
  ) {
    if (current) return
    const controller = new AbortController()
    current = controller
    const deadline = remote
      ? setTimeout(() => {
          if (current !== controller) return
          cancel()
          unavailable(Error(t('security.status.connectionTimeout')))
        }, 12_000)
      : undefined
    try {
      const view = await request<SecurityStatus>(
        touch ? 'security/activity' : 'security/status',
        touch ? {} : undefined,
        controller.signal,
      )
      if (current !== controller) return
      if (remote && (!view?.remote || (view.state !== 'ready' && view.state !== 'ticket')))
        throw Error(t('security.status.mobileUnavailable'))
      accept(view)
    } catch (error) {
      if (current === controller) unavailable(error)
    } finally {
      clearTimeout(deadline)
      if (current === controller) current = undefined
    }
  }
  return { run, cancel, busy: () => !!current }
}
