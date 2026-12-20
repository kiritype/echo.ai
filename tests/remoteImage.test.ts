import assert from 'node:assert/strict'
import dns from 'node:dns/promises'
import { EventEmitter } from 'node:events'
import https from 'node:https'
import { Readable } from 'node:stream'
import test, { type TestContext } from 'node:test'
import { crc32 } from 'node:zlib'
import sharp from 'sharp'
import { fetchRemoteImage } from '../server/media/remoteImage.ts'

const url = 'https://art.echo-fixture.net/의상/1.webp?part=one#local'
const failure = { message: '외부 이미지를 불러올 수 없습니다.' }
const load = (source = url) => fetchRemoteImage(source, new AbortController().signal)
const fixture = () => sharp({ create: { width: 3, height: 2, channels: 4, background: '#45728dce' } })

type Packet = { status?: number; headers?: Record<string, string>; body?: Buffer[] }
function transport(t: TestContext, resolve: (host: string) => Promise<string[]> = async () => ['1.1.1.1']) {
  const packets: Packet[] = []
  const requests: https.RequestOptions[] = []
  const hosts: string[] = []
  t.mock.method(dns, 'lookup', async (host: string) => {
    hosts.push(host)
    return (await resolve(host)).map((address) => ({ address }))
  })
  t.mock.method(https, 'get', (options: https.RequestOptions, callback: (s: Readable) => void) => {
    requests.push(options)
    const packet = packets.shift()
    if (!packet) throw Error('unexpected request')
    callback(Object.assign(Readable.from(packet.body ?? []), {
      statusCode: packet.status ?? 200,
      headers: packet.headers ?? {},
    }))
    return new EventEmitter()
  })
  return { packets, requests, hosts }
}

test('remote raster images retain their bytes and use pinned TLS without credentials or ambient proxies', async (t) => {
  const { packets, requests, hosts } = transport(t)
  for (const format of ['webp', 'png', 'gif', 'jpeg', 'avif'] as const) {
    const data = await fixture()[format]().toBuffer()
    const type = 'image/' + format
    packets.push({ headers: { 'content-type': type }, body: [data.subarray(0, 5), data.subarray(5)] })
    assert.deepEqual(await load(), { data, type })
  }
  assert.equal(requests.length, 5)
  assert.equal(hosts[0], 'art.echo-fixture.net.')
  const first = requests[0]
  assert.equal(first.hostname, '1.1.1.1')
  assert.equal(first.servername, 'art.echo-fixture.net')
  assert.equal(first.rejectUnauthorized, true)
  assert.equal(first.auth, undefined)
  assert.equal(first.path, '/%EC%9D%98%EC%83%81/1.webp?part=one')
  assert.deepEqual(Object.keys(first.headers!).sort(), ['accept', 'host'])
  assert.equal((first.headers as Record<string, string>).host, first.servername)
  assert.ok(first.agent instanceof https.Agent)
  assert.notEqual(first.agent, https.globalAgent)
  assert.deepEqual(first.agent.options.proxyEnv, {})
  assert.equal(first.agent.options.keepAlive, false)
})

test('remote AVIF rejects corrupt pixel data and invalid box lengths', async (t) => {
  const { packets } = transport(t)
  const data = await fixture().avif().toBuffer()
  const corrupt = Buffer.from(data)
  corrupt.fill(0, corrupt.indexOf('mdat') + 4)
  for (const bytes of [corrupt, Buffer.concat([data, Buffer.from('extra')])]) {
    packets.push({ headers: { 'content-type': 'image/avif' }, body: [bytes] })
    await assert.rejects(load(), failure)
  }
})

test('animated WebP frames and timing survive intact, but excessive frames and dimensions are rejected', async (t) => {
  const { packets } = transport(t)
  const animation = (pages: number) =>
    sharp(Buffer.from(Array.from({ length: pages * 3 }, (_, index) => index % 2 ? 255 : 0)), {
      raw: { width: 1, height: pages, channels: 3, pageHeight: 1 },
    }).webp({ lossless: true, delay: 100 }).toBuffer()
  const data = await animation(2)
  const long = await animation(201)
  const huge = await fixture().png().toBuffer()
  // Change only IHDR and its checksum. No allocation of a full-sized test frame.
  huge.writeUInt32BE(7000, 16)
  huge.writeUInt32BE(6000, 20)
  huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29)
  assert.equal((await sharp(long).metadata()).pages, 201)
  assert.equal((await sharp(huge).metadata()).width, 7000)
  packets.push({ body: [data] }, { body: [long] }, { body: [huge] })
  assert.deepEqual(await load(), { data, type: 'image/webp' })
  await assert.rejects(load(), failure)
  await assert.rejects(load(), failure)
})

test('invalid schemes, credentials, ports, special hosts and non-public IP literals never reach DNS or HTTPS', async (t) => {
  const { hosts, requests } = transport(t)
  for (const source of [
    'http://art.echo-fixture.net/photo', 'https://user:pass@art.echo-fixture.net/photo',
    'https://art.echo-fixture.net:8443/photo', 'file:///photo', 'https://art.echo-fixture.net/' + 'a'.repeat(8200),
    ...[
      'localhost', 'test.localhost.', 'machine', 'service.local', 'server.internal', 'example.com',
      '0', '127.1', '2130706433', '0x7f000001', '10.10.10.10', '100.100.100.200', '169.254.169.254',
      '172.20.1.2', '192.168.0.2', '192.0.2.5', '198.18.0.1', '203.0.113.2', '224.1.2.3', '255.255.255.255',
      '[::]', '[::1]', '[::ffff:127.0.0.1]', '[fc00::1]', '[fe80::1]', '[2001:db8::1]', '[2002:7f00:1::]',
    ].map((host) => 'https://' + host + '/photo'),
  ]) await assert.rejects(load(source), failure)
  assert.deepEqual(hosts, [])
  assert.deepEqual(requests, [])
})

test('each redirect repeats DNS checks, including mixed answers, and refuses downgrades and loops', async (t) => {
  let answers = ['1.1.1.1']
  const { packets, requests, hosts } = transport(t, async () => answers)
  const redirect = (location: string) => ({ status: 302, headers: { location, 'set-cookie': 'unused=value' } })
  for (const location of ['https://localhost/file', 'https://10.1.2.3', 'http://1.1.1.1', 'https://a:b@1.1.1.1']) {
    const count = requests.length
    packets.push(redirect(location))
    await assert.rejects(load(), failure)
    assert.equal(requests.length, count + 1)
  }
  answers = ['1.1.1.1', '::ffff:10.0.0.2']
  const count = requests.length
  await assert.rejects(load(), failure)
  assert.equal(requests.length, count)
  answers = ['2606:4700:4700::1111']
  const data = await fixture().webp().toBuffer()
  packets.push(redirect('/two'), redirect('//cdn.echo-fixture.net/three'), { body: [data] })
  assert.deepEqual((await load()).data, data)
  assert.deepEqual(hosts.slice(-3), ['art.echo-fixture.net.', 'art.echo-fixture.net.', 'cdn.echo-fixture.net.'])
  assert.equal(requests.at(-1)?.hostname, answers[0])
  assert.equal(requests.at(-1)?.servername, 'cdn.echo-fixture.net')
  assert.deepEqual(Object.keys(requests.at(-1)!.headers!).sort(), ['accept', 'host'])
  packets.push(...Array(4).fill(redirect('/repeat')))
  await assert.rejects(load(), failure)
  assert.equal(requests.length, count + 7)
})

test('a public redirect cannot rebind the same host to a private destination', async (t) => {
  const answers = [['1.1.1.1'], ['192.168.2.1']]
  const { packets, requests } = transport(t, async () => answers.shift()!)
  packets.push({ status: 307, headers: { location: '/redirected' } })
  await assert.rejects(load(), failure)
  assert.equal(requests.length, 1)
})

test('wrong media, corrupt pixels, oversized bodies and provider errors all fail with one safe message', async (t) => {
  const { packets } = transport(t)
  const png = await fixture().png().toBuffer()
  const corrupt = Buffer.from(png)
  corrupt[corrupt.indexOf('IDAT') + 4] ^= 0xff
  const limit = 10 * 1024 * 1024
  for (const packet of [
    { headers: { 'content-type': 'image/webp' }, body: [Buffer.from('<svg/>')] },
    { headers: { 'content-type': 'image/png' }, body: [Buffer.from('<html>private</html>')] },
    { headers: { 'content-type': 'image/svg+xml' }, body: [png] },
    { headers: { 'content-type': 'image/jpeg' }, body: [png] },
    { headers: { 'content-encoding': 'gzip' }, body: [png] },
    { status: 403, body: [Buffer.from('private response')] },
    { body: [corrupt] },
    { headers: { 'content-length': String(limit + 1) }, body: [png] },
    { headers: { 'content-length': '3' }, body: [png] },
    { body: [Buffer.alloc(limit), png] },
  ] as Packet[]) {
    packets.push(packet)
    await assert.rejects(load(), failure)
  }
  packets.push({ headers: { 'content-type': 'application/octet-stream' }, body: [png] })
  assert.deepEqual(await load(), { data: png, type: 'image/png' })
})

test('abort and the single deadline stop delayed DNS without connecting or exposing the source', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  let finish!: (addresses: string[]) => void
  const { requests } = transport(t, () => new Promise((resolve) => { finish = resolve }))
  const controller = new AbortController()
  const cancelled = fetchRemoteImage(url, controller.signal)
  controller.abort(Error('private cancellation text'))
  await assert.rejects(cancelled, failure)
  finish(['1.1.1.1'])
  const timed = load()
  t.mock.timers.tick(10_000)
  await assert.rejects(timed, failure)
  finish(['1.1.1.1'])
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(requests.length, 0)
})
