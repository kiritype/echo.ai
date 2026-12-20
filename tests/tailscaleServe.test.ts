import assert from 'node:assert/strict'
import test from 'node:test'
import { createServeDriver, type ServeEndpoint } from '../server/security/tailscale.ts'

const status = {
  BackendState: 'Running',
  Self: { DNSName: 'pc.test-net.ts.net.', UserID: 52 },
  User: { 52: { LoginName: 'owner@example.org' } },
}
const origin = 'https://pc.test-net.ts.net'
const grant = 'https://login.tailscale.com/f/serve?node=nExample1234'

// Exercise the process boundary, including Windows argument quoting and abort.
// The fixture accepts only read-only status calls and a foreground Serve command.
const fixture = String.raw`
  const [options, ...args] = process.argv.slice(1)
  const { state, config, port, response } = JSON.parse(options)
  const command = args.join(' ')
  if (command === 'status --json --peers=false') {
    console.log(JSON.stringify(state))
  } else if (command === 'serve status --json') {
    console.log(JSON.stringify(config))
  } else if (command === 'serve --https=' + port + ' http://127.0.0.1:55000') {
    if (response === 'approval' || response === 'waiting') {
      console.log('https://login.tailscale.com.evil.example/f/serve?node=bad')
      console.log('https://login.tailscale.com/f/funnel?node=bad')
      process.stdout.write('Serve is not enabled on your tailnet.\nTo enable, visit:\n  https://login.tailscale.co')
      setTimeout(() => {
        console.log('m/f/serve?node=nExample1234\r\n')
        if (response === 'approval') setTimeout(start, 10)
      }, 10)
    } else if (response === 'error') {
      console.error('error: some-private-value')
      process.exit(1)
    } else start()
    if (response !== 'exit') setInterval(() => {}, 1000)
  } else process.exit(2)

  function start() {
    console.log(response === 'funnel' ? 'Available on the internet:' : 'Available within your tailnet:')
    console.log('\nhttps://pc.test-net.ts.net' + (port === 443 ? '' : ':' + port) + '/')
    console.log('|-- proxy http://127.0.0.1:' + (response === 'other' ? 55001 : 55000))
    console.log('\nPress Ctrl+C to exit.')
  }
`

function cli(config: unknown, port = 443, response = 'start', state: unknown = status) {
  return createServeDriver(process.execPath, [
    '-e',
    fixture,
    '--',
    JSON.stringify({ state, config, port, response }),
  ])
}

test('Serve waits for HTTPS approval, preserves unrelated routes and ends with its own foreground child', async () => {
  const control = new AbortController()
  const calls: (string | ServeEndpoint)[] = []
  const serve = cli({ TCP: { 3000: { HTTP: true }, 8000: { HTTP: true } } }, 443, 'approval')
  await serve(55000, control.signal, {
    approval: (url) => calls.push(url),
    ready: (endpoint) => {
      calls.push(endpoint)
      control.abort()
    },
  })
  assert.deepEqual(calls, [grant, { origin, login: 'owner@example.org' }])
})

test('Serve reserves a different HTTPS port for conflicts with foreground and Funnel shares', async () => {
  const serve = cli(
    { AllowFunnel: { 'pc.test-net.ts.net:443': true }, Foreground: { busy: { TCP: { 8443: {} } } } },
    10000,
  )
  const control = new AbortController()
  let endpoint
  await serve(55000, control.signal, {
    approval: assert.fail,
    ready: (value) => {
      endpoint = value
      control.abort()
    },
  })
  assert.deepEqual(endpoint, { origin: origin + ':10000', login: 'owner@example.org' })
})

test('Serve can be stopped before approving and does not reuse a stale approval', async () => {
  const control = new AbortController()
  const approvals: string[] = []
  await cli(null, 443, 'waiting')(55000, control.signal, {
    approval: (url) => {
      approvals.push(url)
      control.abort()
    },
    ready: () => assert.fail(),
  })
  assert.deepEqual(approvals, [grant])
})

test('Serve fails closed for invalid identities, unsafe routes, conflicts and private diagnostics', async () => {
  const events = { ready: () => assert.fail(), approval: () => assert.fail() }
  const signal = new AbortController().signal
  for (const state of [
    { BackendState: 'Stopped' },
    { ...status, User: {} },
    { ...status, Self: { UserID: 52, DNSName: 'pc.test-net.ts.net@other.example' } },
  ])
    await assert.rejects(cli(null, 443, 'error', state)(55000, signal, events), /Tailscale/)
  await assert.rejects(cli({ TCP: { 443: {}, 8443: {}, 10000: {} } })(55000, signal, events), /포트/)
  await assert.rejects(cli({ Foreground: 'unrecognized' })(55000, signal, events), /설정/)
  for (const response of ['error', 'funnel', 'other'])
    await assert.rejects(cli(null, 443, response)(55000, signal, events), (error: Error) => {
      assert.match(error.message, /시작하지 못했습니다/)
      assert.doesNotMatch(error.message, /some-private-value/)
      return true
    })
})

test('unexpected end of Serve is reported after a successful start', async () => {
  const starts: ServeEndpoint[] = []
  await assert.rejects(
    cli(null, 443, 'exit')(55000, new AbortController().signal, {
      ready: (endpoint) => starts.push(endpoint),
      approval: assert.fail,
    }),
    /종료/,
  )
  assert.deepEqual(starts, [{ origin, login: 'owner@example.org' }])
})
