import { createHash, randomBytes } from 'node:crypto'
import { z } from 'zod'
import type { Express } from 'express'
import type { ModelConfig } from '../../shared/models/config.ts'
import { DEFAULT_URLS } from './providers.ts'
import { idSchema } from '../storage/schema.ts'

type Approval = {
  connection: string
  host: string
  state: string
  verifier: string
  status: 'waiting' | 'exchanging' | 'ready' | 'failed'
  key?: string
}
const token = () => randomBytes(32).toString('base64url')
const callback = '/openrouter/callback'
const result = '/openrouter/result'
const validHost = (host: string) => /^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)

// The browser holds only a short-lived receipt. Neither it nor the PKCE verifier
// is sent to the model API, stored in a settings file, or placed in a callback URL.
export function registerOpenRouter(app: Express) {
  const approvals = new Map<string, Approval>()
  app.get(callback, async (req, res) => {
    res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' })
    const { code, state } = req.query
    const host = req.get('host') ?? ''
    const flow = [...approvals.values()].find((item) => item.state === state && item.host === host)
    if (!validHost(host) || !flow || flow.status !== 'waiting') {
      res.status(400).type('text').send('승인 요청을 확인할 수 없습니다. Echo로 돌아가 다시 시작하세요.')
      return
    }
    flow.status = 'exchanging'
    try {
      if (typeof code !== 'string' || !code || code.length > 4096) throw Error()
      const response = await fetch(DEFAULT_URLS.openrouter + '/auth/keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({ code, code_verifier: flow.verifier, code_challenge_method: 'S256' }),
      })
      if (!response.ok) throw Error()
      const { key } = await response.json()
      if (typeof key !== 'string' || !/^[!-~]{1,8192}$/.test(key)) throw Error()
      flow.key = key
      flow.status = 'ready'
    } catch {
      flow.status = 'failed'
    }
    res.redirect(303, result)
  })
  app.get(result, (req, res) => {
    if (!validHost(req.get('host') ?? '')) return res.sendStatus(403)
    res
      .set('Cache-Control', 'no-store')
      .type('text')
      .send('이 탭을 닫고 Echo 연결 관리에서 승인 결과를 확인하세요.')
  })

  function registerLocalRoutes() {
    app.post('/api/openrouter/authorize', (req, res) => {
      if (approvals.size >= 16) throw new Error('진행 중인 승인을 취소하거나 잠시 뒤 다시 시도하세요.')
      const host = req.get('host')!
      const {
        connectionId: connection,
        limit,
        expiration,
      } = z
        .object({
          connectionId: idSchema,
          limit: z.number().positive().lt(1_000_000).multipleOf(0.01).optional(),
          expiration: z
            .enum(['1-hour', '1-day', '7-days', '30-days', '90-days', '180-days', '1-year', 'never'])
            .optional(),
        })
        .parse(req.body)
      const receipt = 'oauth:' + token()
      const state = token()
      const verifier = token()
      approvals.set(receipt, { connection, host, state, verifier, status: 'waiting' })
      setTimeout(() => approvals.delete(receipt), 600_000).unref()
      const query = new URLSearchParams({
        callback_url: 'http://' + host + callback,
        code_challenge: createHash('sha256').update(verifier).digest('base64url'),
        code_challenge_method: 'S256',
        key_label: 'Echo AI',
        ...(limit !== undefined && { limit: limit.toFixed(2) }),
        ...(expiration && { expiration }),
        state,
      })
      res.json({ receipt, url: 'https://openrouter.ai/auth?' + query })
    })
    app.post('/api/openrouter/status', (req, res) => {
      const { receipt, cancel } = req.body
      const flow = approvals.get(receipt)
      if (cancel === true) approvals.delete(receipt)
      res.json({ status: flow?.status ?? 'expired' })
    })
  }

  function authorize<T extends Pick<ModelConfig, 'provider' | 'baseUrl' | 'apiKey'>>(cfg: T, id?: string): T {
    if (!cfg.apiKey.startsWith('oauth:')) return cfg
    const flow = approvals.get(cfg.apiKey)
    if (
      cfg.provider !== 'openrouter' ||
      cfg.baseUrl !== DEFAULT_URLS.openrouter ||
      flow?.status !== 'ready' ||
      !flow.key ||
      flow.connection !== id
    )
      throw new Error('OpenRouter 승인이 만료되었거나 연결이 다릅니다. 다시 승인하세요.')
    return { ...cfg, apiKey: flow.key }
  }
  return {
    registerLocalRoutes,
    authorize,
    clear: () => approvals.clear(),
    consume: (receipt: string) => approvals.delete(receipt),
  }
}
