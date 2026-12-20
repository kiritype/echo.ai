import dns from 'node:dns/promises'
import { once } from 'node:events'
import type { IncomingMessage } from 'node:http'
import https from 'node:https'
import { BlockList, isIP } from 'node:net'
import sharp from 'sharp'

const maxBytes = 10 * 1024 * 1024
const maxPixels = 36_000_000
const timeout = 10_000
const redirects = new Set([301, 302, 303, 307, 308])
// Never inherit a proxy or pool a socket across separately vetted requests.
const direct = new https.Agent({ proxyEnv: {}, keepAlive: false, maxCachedSessions: 0 })
const excluded = new BlockList()
const globalV6 = new BlockList()
globalV6.addSubnet('2000::', 3, 'ipv6')
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '168.63.129.16/32',
  '169.254.0.0/16', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.31.196.0/24',
  '192.52.193.0/24', '192.88.99.0/24', '192.168.0.0/16', '192.175.48.0/24', '198.18.0.0/15',
  '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '2620:4f:8000::/48', '3ffe::/16', '3fff::/20',
]) {
  const [ip, length] = cidr.split('/')
  excluded.addSubnet(ip, Number(length), isIP(ip) === 6 ? 'ipv6' : 'ipv4')
}

function isPublic(ip: string) {
  if (isIP(ip) === 4) return !excluded.check(ip)
  return isIP(ip) === 6 && !ip.includes('%') && globalV6.check(ip, 'ipv6') && !excluded.check(ip, 'ipv6')
}

async function connect(url: URL, signal: AbortSignal) {
  signal.throwIfAborted()
  if (url.protocol !== 'https:' || url.port || url.username || url.password || url.href.length > 8192)
    throw Error()
  const name = url.hostname.replace(/^\[|\]$/g, '')
  const literal = isIP(name)
  if (!literal) {
    if (
      !name.includes('.') || name.length > 253 ||
      !name.split('.').every((part) => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part)) ||
      /(?:^|\.)(?:localhost|local|localdomain|internal|home|lan|corp|private|onion|arpa|alt|invalid|test|example|example\.(?:net|com|org))$/.test(name)
    ) throw Error()
  }
  // Absolute DNS names prevent the resolver from appending local search domains.
  const addresses = literal ? [name] : (await dns.lookup(name + '.', { all: true })).map((r) => r.address)
  signal.throwIfAborted()
  if (!addresses.length || !addresses.every(isPublic)) throw Error()
  // Connect to the validated IP directly. SNI, certificate verification and
  // the HTTP Host header still identify the original site.
  return new Promise<IncomingMessage>((resolve, reject) => {
    https.get({
      hostname: addresses.find((ip) => isIP(ip) === 4) ?? addresses[0],
      servername: literal ? '' : name,
      rejectUnauthorized: true,
      agent: direct,
      signal,
      path: url.pathname + url.search,
      headers: { host: url.host, accept: 'image/webp,image/png,image/jpeg,image/gif,image/avif' },
    }, resolve).on('error', reject)
  })
}

// Check signatures before invoking an image parser so SVG and other document
// formats never reach libvips, even with a misleading HTTP Content-Type.
function rasterType(data: Buffer) {
  const head = data.toString('latin1', 0, 16)
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP' && data.readUInt32LE(4) + 8 === data.length)
    return 'webp'
  if (head.startsWith('\x89PNG\r\n\x1a\n') && data.toString('latin1', data.length - 8) === 'IEND\xaeB\x60\x82')
    return 'png'
  if (head.startsWith('\xff\xd8\xff') && data.readUInt16BE(data.length - 2) === 0xffd9) return 'jpeg'
  if (/^GIF8[79]a/.test(head) && data.at(-1) === 0x3b) return 'gif'
  if (/^ftypavi[fs]/.test(head.slice(4))) return 'avif'
  throw Error()
}

async function readImage(response: IncomingMessage, signal: AbortSignal) {
  const headers = response.headers
  const length = headers['content-length']
  if (
    response.statusCode !== 200 || Number(length) > maxBytes ||
    (headers['content-encoding'] && headers['content-encoding'] !== 'identity')
  ) throw Error()
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of response) {
    size += chunk.length
    if (size > maxBytes) throw Error()
    chunks.push(chunk)
  }
  signal.throwIfAborted()
  if (length !== undefined && Number(length) !== size) throw Error()
  const data = Buffer.concat(chunks, size)
  const format = rasterType(data)
  const type = 'image/' + format
  const declared = headers['content-type']?.split(';')[0].trim().toLowerCase().replace(/^image\/jpg$/, 'image/jpeg')
  if (declared && declared !== type && declared !== 'application/octet-stream' && declared !== 'binary/octet-stream')
    throw Error()
  const image = sharp(data, { limitInputPixels: maxPixels, animated: true, failOn: 'warning' })
  const info = await image.metadata()
  signal.throwIfAborted()
  if (
    (format === 'avif' ? info.format !== 'heif' || info.compression !== 'av1' : info.format !== format) ||
    (info.pages ?? 1) > 200 || info.width * info.height > maxPixels
  ) throw Error()
  // Exercise the decoder without retaining a full raw frame or re-encoding.
  await image.timeout({ seconds: 5 }).resize(1, 1, { fit: 'fill' }).raw().toBuffer()
  signal.throwIfAborted()
  return { data, type }
}

async function download(source: string, signal: AbortSignal) {
  if (source.length > 8192 || !/^https:\/\/[^/]/i.test(source) || /[\x00-\x20\\]/.test(source)) throw Error()
  let url = new URL(source)
  for (let hop = 0; ; hop++) {
    const response = await connect(url, signal)
    try {
      if (!redirects.has(response.statusCode ?? 0)) return await readImage(response, signal)
      if (hop >= 3 || !response.headers.location) throw Error()
      url = new URL(response.headers.location, url)
    } finally {
      response.destroy()
    }
  }
}

export async function fetchRemoteImage(source: string, signal: AbortSignal): Promise<{ data: Buffer; type: string }> {
  const deadline = new AbortController()
  const timer = setTimeout(() => deadline.abort(), timeout)
  const combined = AbortSignal.any([signal, deadline.signal])
  try {
    combined.throwIfAborted()
    // The one deadline covers DNS, every redirect, streaming and decoding.
    const stopped = once(combined, 'abort').then(() => { throw Error() })
    return await Promise.race([download(source, combined), stopped])
  } catch {
    throw Error('외부 이미지를 불러올 수 없습니다.')
  } finally {
    clearTimeout(timer)
    deadline.abort()
  }
}
