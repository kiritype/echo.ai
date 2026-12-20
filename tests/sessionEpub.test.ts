import assert from 'node:assert/strict'
import { buffer } from 'node:stream/consumers'
import test from 'node:test'
import sharp from 'sharp'
import yauzl from 'yauzl'
import { renderEpub } from '../src/chat/export/epub.ts'
import type { Book, BookMessage } from '../src/chat/export/book.ts'

const updated = Date.parse('2026-03-01T12:34:56.789Z')
const book = (messages: BookMessage[]): Book => ({
  title: '봄 & 여름 <둘>',
  work: '하늘의 "기록"',
  updated,
  messages,
  images: new Map(),
})

async function unpack(input: Book) {
  const progress: number[] = []
  const blob = await renderEpub(input, new AbortController().signal, (current, total) => {
    assert.equal(total, input.messages.length)
    progress.push(current)
  })
  assert.deepEqual(
    progress,
    input.messages.map((_, i) => i + 1),
  )
  assert.equal(blob.type, 'application/epub+zip')
  const bytes = Buffer.from(await blob.arrayBuffer())
  assert.equal(bytes.readUInt32LE(0), 0x04034b50)
  assert.equal(bytes.readUInt16LE(6) & 1, 0, 'the mimetype entry must not be encrypted')
  assert.equal(bytes.readUInt16LE(8), 0, 'the mimetype entry must be stored')
  assert.equal(bytes.readUInt16LE(26), 8)
  assert.equal(bytes.readUInt16LE(28), 0, 'no extra field')
  assert.equal(bytes.toString('ascii', 30, 58), 'mimetypeapplication/epub+zip')

  // Read the archive with a separate implementation, not the writer.
  const zip = await yauzl.fromBufferPromise(bytes)
  const entries = new Map<string, Buffer>()
  try {
    for await (const file of zip.eachEntry()) {
      assert.ok(!entries.has(file.fileName))
      entries.set(file.fileName, await buffer(await zip.openReadStreamPromise(file)))
    }
  } finally {
    zip.close()
  }
  function text(path: string) {
    const data = entries.get(path)
    assert.ok(data, path)
    return data.toString('utf8')
  }

  assert.equal(text('mimetype'), blob.type)
  assert.match(text('META-INF/container.xml'), /full-path="EPUB\/book\.opf"/)
  const opf = text('EPUB/book.opf')
  const items = new Map([...opf.matchAll(/<item id="([^"]+)" href="([^"]+)"/g)].map((m) => [m[1], m[2]]))
  assert.equal(entries.size, items.size + 3)
  for (const path of items.values()) assert.ok(entries.has('EPUB/' + path))
  const spine = [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map((m) => items.get(m[1]))
  const nav = text('EPUB/nav.xhtml')
  assert.match(nav, /<nav epub:type="toc"/)
  const chapters = [...nav.matchAll(/<a href="([^"]+)"/g)].map((m) => m[1])
  assert.deepEqual(spine, ['nav.xhtml', ...chapters])
  return { entries, opf, nav, chapters: chapters.map((name) => text('EPUB/' + name)) }
}

test('EPUB keeps a Korean opening and conversation in order and treats message markup as text', async () => {
  const input = book([
    { role: 'opening', label: '첫 장면', parts: [{ kind: 'text', text: '창문 너머 🌧' }] },
    { role: 'user', label: '서하 & 새벽', parts: [{ kind: 'text', text: '첫 줄\r\n둘째 줄\n\n다음 문단' }] },
    {
      role: 'assistant',
      label: '답변',
      parts: [{ kind: 'text', text: '<script>1</script>\u0000\ud800 끝' }],
    },
  ])
  const { opf, nav, chapters } = await unpack(input)
  assert.match(opf, /<dc:title>봄 &amp; 여름 &lt;둘&gt;<\/dc:title>/)
  assert.match(opf, /<dc:language>ko<\/dc:language>/)
  assert.match(opf, /dcterms:modified">2026-03-01T12:34:56Z/)
  assert.match(nav, /하늘의 &quot;기록&quot;/)
  assert.match(nav, /첫 장면.*1턴/s)
  assert.equal(chapters.length, 2)
  assert.match(chapters[0], /창문 너머 🌧/)
  assert.match(
    chapters[1],
    /서하 &amp; 새벽.*첫 줄<br\/>둘째 줄<\/p><p>다음 문단.*답변.*&lt;script&gt;1.*끝/s,
  )
  assert.doesNotMatch(chapters.join(''), /<script|\u0000|창문 너머.*창문 너머/s)
})

test('EPUB embeds only referenced pictures once, retains their locations and marks each missing image', async () => {
  const key = 'https://hidden.invalid/private.jpg?signature=123'
  const input = book([
    { role: 'user', label: '여행자', parts: [{ kind: 'image', key, alt: '한낮' }] },
    {
      role: 'assistant',
      label: '답변',
      parts: [
        { kind: 'text', text: '오후' },
        { kind: 'image', key: '/uploads/private.png', alt: '밤 "비" <빛>' },
        { kind: 'image', key: 'missing', alt: '미등록 & 그림' },
        { kind: 'image', key, alt: '다시 한낮' },
        { kind: 'image', key: 'missing', alt: '' },
      ],
    },
  ])
  const large = await sharp({ create: { width: 240, height: 1800, channels: 3, background: 'purple' } })
    .png({ compressionLevel: 0 })
    .toBuffer()
  const small = await sharp({ create: { width: 5, height: 5, channels: 3, background: 'blue' } })
    .jpeg()
    .toBuffer()
  input.images.set('/uploads/private.png', { mime: 'image/png', bytes: large, width: 240, height: 1800 })
  input.images.set(key, { mime: 'image/jpeg', bytes: small, width: 5, height: 5 })
  input.images.set('unused', { mime: 'image/jpeg', bytes: new Uint8Array(small), width: 5, height: 5 })
  const { entries, opf, chapters } = await unpack(input)
  assert.equal([...entries.keys()].filter((name) => name.includes('images/')).length, 2)
  assert.match(opf, /media-type="image\/png"/)
  assert.match(opf, /media-type="image\/jpeg"/)
  const [chapter] = chapters
  const sources = [...chapter.matchAll(/<img src="([^"]+)"/g)].map((m) => m[1])
  assert.equal(sources.length, 3)
  assert.equal(sources[0], sources[2])
  assert.deepEqual(entries.get('EPUB/' + sources[0]), small)
  assert.deepEqual(entries.get('EPUB/' + sources[1]), large)
  assert.match(
    chapter,
    /한낮.*오후.*밤 &quot;비&quot; &lt;빛&gt;.*\[이미지 누락 · 미등록 &amp; 그림\].*다시 한낮.*\[이미지 누락\]/s,
  )
  assert.doesNotMatch(opf + chapter, /private|hidden\.invalid|signature|\/uploads\/|<빛>/)
})

test('EPUB splits a long conversation at turn boundaries, keeping the very last input', async () => {
  const messages: BookMessage[] = []
  for (let turn = 1; turn <= 45; turn++) {
    messages.push({ role: 'user', label: '손님', parts: [{ kind: 'text', text: '질문-' + turn }] })
    messages.push({ role: 'assistant', label: '답변', parts: [{ kind: 'text', text: '결과-' + turn }] })
  }
  messages.push({ role: 'user', label: '손님', parts: [{ kind: 'text', text: '마지막 입력' }] })
  const { chapters } = await unpack(book(messages))
  assert.ok(chapters.length > 1)
  for (const chapter of chapters) assert.match(chapter, /질문-/)
  assert.deepEqual(
    chapters.flatMap((chapter) => [...chapter.matchAll(/<p>([^<]+)<\/p>/g)].map((m) => m[1])),
    messages.map((m) => m.parts[0].kind === 'text' && m.parts[0].text),
  )
  const empty = await unpack(book([]))
  assert.match(empty.chapters[0], /저장된 메시지가 없습니다/)
})

test('EPUB stops before starting and while reporting message progress', async () => {
  const input = book(Array(5).fill({ role: 'user', label: '손님', parts: [{ kind: 'text', text: '질문' }] }))
  await assert.rejects(
    renderEpub(input, AbortSignal.abort(), () => assert.fail()),
    { name: 'AbortError' },
  )
  const control = new AbortController()
  const seen: number[] = []
  await assert.rejects(
    renderEpub(input, control.signal, (current) => {
      seen.push(current)
      if (current === 2) control.abort()
    }),
    { name: 'AbortError' },
  )
  assert.deepEqual(seen, [1, 2])
})
