import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createWriteStream, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { DatabaseSync } from 'node:sqlite'
import { pipeline } from 'node:stream/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { openPromise } from 'yauzl'
import { defaultPrompts } from '../../shared/types.ts'
import { defaultRoomModels } from '../../shared/models/roomModels.ts'
import { platformPromptV010 } from '../../tests/platformPromptFixture.ts'

const name = 'Echo-AI-windows-x64.zip'
const archive = resolve(import.meta.dirname, '../../release', name)
const { version } = JSON.parse(readFileSync(resolve(import.meta.dirname, '../../package.json'), 'utf8'))
const digest = createHash('sha256').update(readFileSync(archive)).digest('hex')
assert.equal(readFileSync(archive + '.sha256', 'utf8'), digest + '  ' + name + '\n')

// Unpack the actual release away from the source tree. Neither the workstation's
// node_modules nor the user's live data folder should be needed to run Echo.
const temp = realpathSync(tmpdir())
const dir = mkdtempSync(join(temp, 'Echo 실행 검사 '))
async function unpack() {
  const zip = await openPromise(archive)
  for await (const entry of zip.eachEntry()) {
    const file = entry.fileName
    assert.doesNotMatch(
      file,
      /(^|\/)(\.|data\/|smoke-data\/|private-notes\/|uploads\/|tmp\/|security\.json$)|\.sqlite|\.map$|AGENTS\.md|:/i,
    )
    const target = resolve(dir, file)
    assert.ok(target.startsWith(dir + sep))
    mkdirSync(dirname(target), { recursive: true })
    await pipeline(await zip.openReadStreamPromise(entry), createWriteStream(target, { flags: 'wx' }))
  }
  assert.deepEqual(
    readFileSync(join(dir, 'LICENSE.txt')),
    readFileSync(resolve(import.meta.dirname, '../../LICENSE')),
  )
  assert.match(readFileSync(join(dir, 'licenses/NODE-LICENSE.txt'), 'utf8'), /Copyright Node.js contributors/)
  const notices = readFileSync(join(dir, 'licenses/THIRD-PARTY.txt'), 'utf8')
  for (const pkg of [
    '@img/sharp-win32-x64', '@huggingface/tokenizers', 'qrcode.react', '@pdf-lib/fontkit',
    'pdf-lib', 'pretendard', 'lucide-react', 'onnxruntime-node', 'onnxruntime-common',
  ]) {
    const manifest = resolve(import.meta.dirname, '../../node_modules', pkg, 'package.json')
    assert.ok(notices.includes(pkg + ' ' + JSON.parse(readFileSync(manifest, 'utf8')).version), pkg)
  }
  assert.match(notices, /intfloat\/multilingual-e5-small/)
  for (const file of ['E5-LICENSE', 'ONNXRUNTIME-LICENSE', 'ONNXRUNTIME-NOTICES', 'GPL-3.0', 'LGPL-3.0']) {
    assert.deepEqual(
      readFileSync(join(dir, 'licenses', file + '.txt')),
      readFileSync(join(import.meta.dirname, 'licenses', file + '.txt')),
    )
  }
  const start = readFileSync(join(dir, '시작하기.txt'), 'utf8')
  assert.match(start, /브라우저 열기/)
  assert.match(start, /multilingual-e5-small/)
  const manual = join(dir, 'runtime/manual')
  assert.match(readFileSync(join(manual, 'font-license.txt'), 'utf8'), /SIL OPEN FONT LICENSE/)
  assert.match(readFileSync(join(manual, 'icons-license.txt'), 'utf8'), /Lucide Icons/)
  assert.match(readFileSync(join(manual, 'changelog.html'), 'utf8'), /Echo AI/)
  const screenshots = new Set()
  for (const file of readdirSync(manual).filter((file) => file.endsWith('.html'))) {
    const html = readFileSync(join(manual, file), 'utf8')
    for (const [, image] of html.matchAll(/src="images\/([^"]+\.jpg)"/g)) screenshots.add(image)
  }
  assert.ok(screenshots.size > 0)
  assert.deepEqual(new Set(readdirSync(join(manual, 'images'))), screenshots)
  const assetFiles = readdirSync(join(dir, 'runtime/dist/assets'))
  for (const chunk of ['transcript', 'pdf', 'epub', 'Pretendard-Regular']) {
    assert.ok(assetFiles.some((name) => name.startsWith(chunk + '-') && name.endsWith('.js')), chunk)
  }
  console.log('ZIP, SHA-256, notices, changelog and %d manual screenshots verified', screenshots.size)
}

function checkTray() {
  const compiler = join(process.env.SystemRoot, 'Microsoft.NET/Framework64/v4.0.30319/csc.exe')
  const test = join(dir, 'TraySmoke.exe')
  const options = { windowsHide: true, stdio: 'inherit', timeout: 30000 }
  execFileSync(
    compiler,
    [
      '/nologo',
      '/codepage:65001',
      '/platform:x64',
      '/r:System.Windows.Forms.dll',
      '/r:System.Drawing.dll',
      '/out:' + test,
      join(import.meta.dirname, 'TraySmoke.cs'),
    ],
    options,
  )
  execFileSync(test, [join(dir, 'Echo.exe'), version], options)
  console.log('Echo.exe %s, tray startup, menu, open actions and exit confirmation verified', version)
}

function start() {
  const { SystemRoot, TEMP, TMP } = process.env
  const child = spawn(join(dir, 'Echo.exe'), ['--probe'], {
    cwd: SystemRoot,
    windowsHide: true,
    timeout: 60000,
    stdio: ['pipe', 'pipe', 'inherit'],
    env: { SystemRoot, TEMP, TMP, PATH: join(SystemRoot, 'System32') },
  })
  const lines = createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  return {
    child,
    closed: once(child, 'close'),
    next: async () => (await lines.next()).value,
  }
}

const sampleKey = randomBytes(32).toString('hex')
let upload
const imagePath = '이슬/1/95.png'
const galleryRoute = 'images/' + imagePath
const responseText = `테스트 응답\n![](/${galleryRoute})\n\n<StatusBoard data='{"place":"매화역"}' />`

async function check(phase) {
  const launcher = start()
  const command = (name) => {
    launcher.child.stdin.write(name + '\n')
    return launcher.next()
  }
  let port
  try {
    const base = await launcher.next()
    assert.match(base || '', /^http:\/\/127\.0\.0\.1:\d+\/$/)
    // Probe runs must not contact GitHub or accept a download before a check.
    assert.equal(await command('update-status'), 'idle')
    assert.equal(await command('update-download'), 'idle')
    port = Number(new URL(base).port)
    if (phase === 'first') assert.notEqual(port, 3321, 'Expected a different port while 3321 is occupied')
    const duplicate = start()
    duplicate.child.stdin.end()
    assert.equal((await duplicate.closed)[0], 2)
    const origin = new URL(base).origin
    let cookie = ''
    const get = async (path, body, type = 'application/json') => {
      const http = await fetch(base + path, {
        signal: AbortSignal.timeout(20000),
        redirect: 'error',
        headers: { origin, cookie, ...(body !== undefined && { 'Content-Type': type }) },
        ...(body !== undefined && {
          method: 'POST',
          body: Buffer.isBuffer(body) ? body : JSON.stringify(body),
        }),
      })
      assert.ok(http.ok, path + ' ' + http.status)
      const updated = http.headers.getSetCookie().at(-1)
      if (updated) {
        assert.ok(/;\s*HttpOnly/i.test(updated))
        cookie = updated.split(';')[0]
      }
      return http
    }
    const api = async (path, body) => (await get('api/' + path, body)).json()
    const home = await get('')
    assert.match(home.headers.get('content-security-policy'), /frame-ancestors 'none'/)
    const assets = [...(await home.text()).matchAll(/["']\/(assets\/[^"']+)["']/g)]
    assert.ok(assets.some((match) => match[1].endsWith('.js')))
    for (const asset of assets) await (await get(asset[1])).arrayBuffer()
    const guide = await (await get('manual/')).text()
    assert.match(guide, /시스템 트레이/)
    assert.match(guide, /브라우저 열기/)
    assert.match(guide, /앱 메뉴와 프로그램 설정/)
    const denied = await fetch(base + 'api/library')
    assert.ok([401, 403, 423].includes(denied.status), 'Unpaired clients must not read user data')
    await denied.body?.cancel()
    assert.equal((await fetch(base + galleryRoute)).status, 401)
    const ticket = await command('ticket')
    assert.ok(/^[A-Za-z0-9_-]{22,128}$/.test(ticket))
    assert.equal((await api('security/session', { ticket })).bundledManual, true)
    assert.ok(cookie)
    if (phase === 'first') await get('api/security/setup', { mode: 'session' })
    assert.equal((await api('security/status')).state, 'ready')
    const sharingOff = {
      state: 'off',
      connected: 0,
      canProtect: phase === 'protected',
      otpEnabled: false,
      autoStart: false,
    }
    assert.deepEqual(await api('security/remote'), sharingOff)
    if (phase === 'protected') {
      const enrollment = await get('api/security/remote/otp', { action: 'begin' })
      assert.equal(enrollment.headers.get('cache-control'), 'no-store')
      assert.ok((await enrollment.json()).uri.startsWith('otpauth://totp/'))
      assert.deepEqual(await api('security/remote'), sharingOff)
      assert.deepEqual(await api('security/remote/otp', { action: 'cancel' }), sharingOff)
      console.log('Local OTP enrollment, status privacy and cancellation verified')
    }
    const reopen = await command('ticket')
    assert.ok(reopen && reopen !== ticket, 'Reopening must issue a fresh link')
    assert.equal((await api('security/session', { ticket: reopen })).state, 'ready')
    const program = await api('security/program')
    assert.equal(program.folder, join(dir, 'smoke-data'))
    assert.deepEqual(program.desktop, { state: 'idle', automatic: phase !== 'resume' })
    if (phase !== 'protected') {
      const automatic = phase === 'resume'
      const changed = await api('security/program', { action: automatic ? 'automatic-on' : 'automatic-off' })
      assert.equal(changed.desktop.automatic, automatic)
      assert.equal(await command('update-status'), 'idle')
    }
    const { bots, rooms, settings } = await api('library')
    assert.equal(settings.contextSize, 100_000)
    assert.equal(settings.chat.maxTokens, 8000)
    assert.equal(settings.memorySize, 8192)
    assert.equal(settings.memory.maxTokens, 1536)
    assert.equal(settings.platformPrompt, defaultPrompts.platformPrompt)
    assert.doesNotMatch(settings.platformPrompt, /상대의 반응부터|명시하거나 위임하지 않은|사용자 차례가 오면/)
    const costDisplay = { currency: 'KRW', exchangeRate: 1412.54, extraPercent: 3.42 }
    if (phase !== 'first') assert.deepEqual(settings.costDisplay, costDisplay)
    assert.equal(settings.labs.namesakes, phase !== 'first')
    assert.ok(!('illustrations' in settings.labs))
    assert.ok(!('illustration' in settings))
    assert.ok(!('distinguishNamesakes' in settings))
    if (phase === 'first') {
      assert.equal(bots.length + rooms.length, 0)
      const cover = Buffer.from(await (await get('art/frequency.webp')).arrayBuffer())
      const { url } = await (await get('api/upload', cover, 'image/webp')).json()
      upload = url.slice(1)
      assert.match(url, /^\/uploads\/[\w-]+\.webp$/)
      assert.equal((await get(upload)).headers.get('content-type'), 'image/webp')
      const item = { id: randomUUID(), path: imagePath, url }
      await api('gallery', { revision: 1, folders: ['이슬', '이슬/1'], items: [item] })
      assert.equal((await get(galleryRoute)).headers.get('content-type'), 'image/webp')
      const { id } = await api('example', {})
      const [example] = (await api('library')).bots
      await api('bots', {
        ...example,
        components: [
          ...example.components,
          {
            id: 'board',
            name: 'StatusBoard',
            description: '상태창',
            code: 'function StatusBoard({data}) { return <div>{data.place}</div> }',
          },
        ],
        lore: [
          ...example.lore,
          {
            id: 'station',
            title: '승강장',
            keywords: ['매화역'],
            content: '승강장은 지하 2층에 있다.',
            always: false,
            enabled: true,
            scanTurns: 3,
            includeOpening: false,
          },
        ],
      })
      const room = await api('bots/' + id + '/rooms', {})
      assert.ok(!('illustrations' in room.prefs))
      const library = await api('actors')
      const expression = { id: randomUUID(), outfit: '', emotion: '웃음', description: '', url }
      const actor = {
        id: randomUUID(),
        version: 1,
        folderId: null,
        name: '견습 기사',
        description: '말수가 적다.\n![](/images/이슬/1/상황코드.png)',
        assets: [{ path: imagePath, url }],
        appearance: '',
        personality: '',
        speech: '',
        examples: '',
        avatar: url,
        expressions: [expression],
        always: true,
        keywords: [],
        scanTurns: 3,
        includeOpening: false,
      }
      const other = {
        ...actor,
        id: randomUUID(),
        description: '항구에서 길을 안내한다.',
        assets: [],
        expressions: [],
        avatar: '',
      }
      await api('actors', { ...library, items: [actor, other] })
      const guest = {
        id: randomUUID(),
        name: actor.name,
        portable: true,
        actorSource: { id: actor.id, version: 1 },
        avatar: url,
        description: actor.description,
        assets: actor.assets,
        role: '손님',
      }
      await api('rooms/' + room.id + '/guests', {
        baseUpdated: room.updated,
        guestCharacters: [
          guest,
          {
            ...guest,
            id: randomUUID(),
            actorSource: { id: other.id, version: 1 },
            avatar: '',
            description: other.description,
            assets: [],
          },
        ],
        guestImages: [
          { id: randomUUID(), name: 'actor_smoke', url, characterId: guest.id, expressionId: expression.id },
        ],
      })
      const plain = await api('rooms/' + room.id + '/memory-context')
      assert.ok(!plain.messages[0].content.includes(actor.name + ' ['))
      assert.ok(!plain.system.includes('동명이인'))
      settings.labs.namesakes = true
      settings.costDisplay = costDisplay
      await api('settings', settings)
      const preview = await api('rooms/' + room.id + '/memory-context')
      const labels = JSON.parse(preview.messages[0].content).participants.filter((label) =>
        label.startsWith(actor.name + ' ['),
      )
      assert.equal(new Set(labels).size, 2)
      const relations = [{ from: labels[0], to: labels[1], label: '동료', detail: '' }]
      const gate = Promise.withResolvers()
      const location = (content) => ({
        subject: '열쇠', attribute: '위치', content, keywords: ['열쇠'], turn: 1, previous: 0,
      })
      const replies = [
        responseText,
        JSON.stringify({ chunks: [{
          turn: 1, summary: '기억', keywords: ['열쇠'], characters: [], facts: [location('작은 금고')], relations,
        }] }),
        '비취 보관함',
      ]
      let requests = 0
      const mock = createServer(async (req, res) => {
        req.resume()
        await gate.promise
        const content = replies[requests++] ?? '산책 ' + requests
        res.setHeader('Content-Type', 'text/event-stream')
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content } }] }) + '\n\n')
        const usage = {
          prompt_tokens: 820,
          completion_tokens: 102,
          completion_tokens_details: { reasoning_tokens: 31 },
        }
        res.end('data: ' + JSON.stringify({ choices: [], usage }) + '\n\ndata: [DONE]\n\n')
      })
      try {
        mock.listen(0, '127.0.0.1')
        await once(mock, 'listening')
        const chat = {
          ...settings.chat,
          baseUrl: `http://127.0.0.1:${mock.address().port}/v1`,
          model: 'mock',
        }
        const defaults = await api('settings', { ...settings, chat, interval: 1 })
        // The room predates model setup. Changing new-chat defaults cannot assign it a destination.
        const previous = await api('rooms/' + room.id)
        assert.deepEqual(previous.prefs.models, room.prefs.models)
        const selected = defaultRoomModels(defaults.settings)
        assert.equal(selected.chat.model, 'mock')
        await api('rooms/' + room.id + '/prefs', {
          title: previous.title,
          baseUpdated: previous.updated,
          prefs: { ...previous.prefs, models: selected },
        })
        await api('rooms/' + room.id + '/send', {
          count: room.count,
          retry: false,
          // The mock records a directed relationship between these two
          // namesakes. Their distinct labels must be present in this pair.
          content: `실행 검사. ${labels[0]} 님은 ${labels[1]} 님을 동료로 여긴다.`,
          background: true,
        })
        assert.equal(await command('status'), 'busy')
        assert.equal(await command('stop'), 'busy')
        gate.resolve()
        const end = Date.now() + 10000
        while ((await api('jobs'))[0]?.stage !== 'done') {
          assert.ok(Date.now() < end, 'Timed out waiting for the mock response and memory')
          await delay(100)
        }
        assert.equal(requests, 2)
        // Exercise the bundled server against a separate fixture in smoke-data.
        const sample = await api('bots/' + id + '/rooms', {})
        assert.deepEqual(sample.prefs.models, selected)
        const path = 'rooms/' + sample.id
        assert.equal(sample.prefs.maxTokens, 8000)
        assert.equal(sample.prefs.historyTurns, 6)
        assert.equal(sample.prefs.chunkTurns, 6)
        assert.equal(sample.prefs.recall.limit, 8)
        const draft = { content: '회중시계' }
        assert.match((await api(path + '/context', draft)).system, /\[사칭 방지\]/)
        await api(path + '/prefs', {
          title: sample.title,
          prefs: { ...sample.prefs, memoryInterval: 0, noImpersonation: false },
        })
        const unguarded = await api(path + '/context', draft)
        assert.ok(unguarded.system.startsWith(settings.platformPrompt))
        assert.doesNotMatch(unguarded.system, /\[사칭 방지\]/)
        for (let i = 0; i < 12; i++) {
          const result = await get('api/' + path + '/send', {
            count: sample.count + i * 2,
            retry: false,
            content: i === 0 ? '회중시계' : '계속 ' + i,
          })
          assert.ok(JSON.parse((await result.text()).trim().split('\n').at(-1)).done)
        }
        assert.equal(requests, 14)
        const [receipt] = await api(path + '/receipts')
        assert.equal(receipt.inputLimit, 100_000)
        assert.equal(receipt.maxTokens, 8000)
        assert.equal(receipt.historyIncluded, 6)
        assert.ok(receipt.recallReport.included.every((hit) => hit.source === 'chunk'))
        assert.deepEqual(receipt.recallReport.included.map((hit) => hit.turn), [1, 2, 3, 4, 5])
        assert.ok(receipt.inputParts.recall > 0)
        assert.doesNotMatch(JSON.stringify(receipt), /회중시계|비취 보관함/)
        const context = await api(path + '/context', { content: '회중시계' })
        assert.match(context.system, /비취 보관함/)
        assert.equal(context.messages.length, 13)
        assert.deepEqual(context.recallReport.included.map((hit) => hit.turn), [1, 2, 3, 4, 5, 6])
        const wide = await api(path + '/prefs', {
          title: sample.title,
          prefs: {
            ...sample.prefs, memoryInterval: 0, historyTurns: 10, chunkTurns: 10, sensitivity: 75,
            recall: { ...sample.prefs.recall, limit: 12 },
          },
        })
        assert.equal(wide.prefs.recall.limit, 12)
        const expanded = await api(path + '/context', draft)
        assert.equal(expanded.historyIncluded, 10)
        assert.deepEqual(expanded.recallReport.included.map((hit) => hit.turn), [1, 2])
        const currentSample = await api(path + '/prefs', {
          title: sample.title,
          prefs: { ...sample.prefs, memoryInterval: 0, chunkTurns: 0, sensitivity: 100, searchMode: 'hybrid' },
        })
        const searched = await api(path + '/context', { content: '회중시계' })
        assert.equal(searched.recallReport.method, 'hybrid')
        assert.equal(searched.recallReport.included[0].score, 100)
        assert.equal(searched.recallReport.included[0].turn, 1)
        const indirect = await api(path + '/context', { content: '휴대용 시계를 담은 상자' })
        assert.equal(indirect.recallReport.method, 'hybrid')
        assert.equal(indirect.recallReport.included[0]?.source, 'semantic')
        assert.equal(indirect.recallReport.included[0]?.turn, 1)
        assert.match(indirect.system, /비취 보관함/)
        console.log('Bundled offline E5 inference and Korean paraphrase recall verified')
        const answerId = currentSample.messageIds[sample.count + 1]
        const excluded = await api(path + '/turn-recall', {
          answerId,
          mode: 'exclude',
          baseUpdated: currentSample.updated,
        })
        const skipped = await api(path + '/context', { content: '회중시계' })
        assert.doesNotMatch(skipped.system, /비취 보관함/)
        const oneOff = await api(path + '/context', {
          content: '다음',
          onceIds: [answerId],
          baseUpdated: excluded.updated,
        })
        assert.equal(oneOff.recallReport.included[0].source, 'once')
        assert.match(oneOff.system, /비취 보관함/)
        await api(path + '/turn-recall', { answerId, mode: 'pin', baseUpdated: excluded.updated })
        const pinned = await api(path + '/context', { content: '다음' })
        const firstPair = currentSample.messages.slice(sample.count, sample.count + 2)
        assert.deepEqual(pinned.messages, [...firstPair, ...oneOff.messages])
        assert.doesNotMatch(pinned.system, /비취 보관함/)
        const [pin] = pinned.recallReport.selected
        assert.equal(pin.turn, 1)
        assert.equal(pin.mode, 'pin')
        assert.equal(pin.outcome, 'included')
        assert.ok(pin.originalTokens > 0)
        assert.equal(requests, 14)
        console.log('Bundled exclusion, one-off override and full original pinned pair verified')
        await api(path + '/delete', { baseUpdated: (await api(path)).updated })
        console.log('Bundled default 6/6/8, wider 10/10/12 and older keyword recall verified')
        const original = await api('rooms/' + room.id)
        assert.equal(original.memory.facts[0].validFrom, 1)
        replies[requests] = '열쇠를 옮겼다.'
        replies[requests + 1] = JSON.stringify({ summary: '이동 완료', facts: [location('옷장')], relations: [] })
        const history = 'rooms/' + room.id
        const content = '열쇠를 옮겨 줘.'
        const next = await api(history + '/context', { content })
        assert.match(next.system, /승강장은 지하 2층에 있다/)
        assert.equal(next.loreReport.included.find((entry) => entry.id === 'station')?.trigger, 'state')
        const sent = await get('api/' + history + '/send', {
          count: original.count, content, retry: false,
        })
        assert.ok(JSON.parse((await sent.text()).trim().split('\n').at(-1)).done)
        const moved = await api(history)
        const answer = (await api(history + '/receipts')).find((entry) => entry.messageId === moved.messageIds.at(-1))
        assert.deepEqual(answer.loreReport, next.loreReport)
        assert.doesNotMatch(JSON.stringify(answer.loreReport), /매화역|지하 2층/)
        console.log('Bundled 100,000-token chat input, status-only lore and receipt verified')
        assert.equal(moved.memory.facts[0].validUntil, 2)
        assert.equal(moved.memory.facts[1].validFrom, 2)
        const current = await api(history + '/context', { content: '열쇠 위치' })
        assert.match(current.system, /옷장/)
        assert.doesNotMatch(current.system, /작은 금고/)
        const restored = await api(history + '/delete-pair', {
          inputId: moved.messageIds.at(-2), answerId: moved.messageIds.at(-1), baseUpdated: moved.updated,
        })
        assert.deepEqual(restored.memory.facts, original.memory.facts)
        await api(history + '/turn-recall', {
          answerId: restored.messageIds.at(-1), mode: 'pin', baseUpdated: restored.updated,
        })
        console.log('Bundled fact replacement and last-turn rollback verified')
      } finally {
        gate.resolve()
        mock.closeAllConnections()
        if (mock.listening) await mock[Symbol.asyncDispose]()
      }
      // On the next launch, exercise the same upgrade path as an unedited v0.1.0 profile.
      await api('settings', { ...(await api('library')).settings, platformPrompt: platformPromptV010 })
    } else {
      assert.equal(bots.length, 1)
      assert.equal(rooms.length, 1)
      const room = await api('rooms/' + rooms[0].id)
      assert.equal(room.prefs.models.chat.model, 'mock')
      assert.deepEqual(room.turnRecall, { [room.messageIds.at(-1)]: 'pin' })
      const allReceipts = await api('rooms/' + room.id + '/receipts')
      assert.equal(allReceipts[0].memoryUpdate.throughTurn, 2)
      assert.equal(allReceipts[0].memoryUpdate.pendingTurns, 0)
      assert.equal(allReceipts[1].detached, true)
      assert.equal(room.memory.facts[0].content, '작은 금고')
      assert.equal(room.memory.facts[0].validUntil, undefined)
      const receipts = allReceipts.slice(2)
      assert.deepEqual(
        receipts.map((item) => item.kind),
        ['memory', 'chat'],
      )
      assert.deepEqual(receipts[1].usage, { input: 820, output: 102, reasoning: 31, visible: 71 })
      assert.ok(receipts[1].inputParts.characters > 0)
      assert.deepEqual(room.lastAnswerTokens, { count: 71, estimated: false })
      const actors = await api('actors')
      assert.equal(actors.items[0].id, room.prefs.guestCharacters[0].actorSource.id)
      assert.equal(actors.items[1].id, room.prefs.guestCharacters[1].actorSource.id)
      assert.notEqual(actors.items[0].id, actors.items[1].id)
      assert.equal(actors.items[0].name, actors.items[1].name)
      const link = room.memory.relations.find((r) => r.fromId === room.prefs.guestCharacters[0].id)
      assert.equal(room.memory.relations.filter((r) => r.fromId === room.prefs.guestCharacters[0].id).length, 1)
      assert.equal(link?.toId, room.prefs.guestCharacters[1].id)
      assert.equal(link.from, link.to)
      assert.equal(room.prefs.guestImages[0].url, '/' + upload)
      assert.equal(actors.items[0].expressions[0].url, '/' + upload)
      assert.ok(!bots[0].characters.some((c) => c.portable))
      const context = await api('rooms/' + room.id + '/context', { content: '방에 들어간다.' })
      assert.equal(context.inputLimit, 100_000)
      assert.equal(context.loreReport.included.find((entry) => entry.id === 'station')?.trigger, 'state')
      assert.match(context.system, /견습 기사/)
      assert.equal(room.messages.at(-1).content, responseText)
      const gallery = await api('gallery')
      assert.equal(gallery.items[0].path, imagePath)
      assert.equal(gallery.usage[gallery.items[0].id].length, 3)
      assert.deepEqual(room.turnAssets[room.count - 1], [{ path: imagePath, url: '/' + upload }])
      assert.deepEqual(await (await get(galleryRoute)).arrayBuffer(), await (await get(upload)).arrayBuffer())
      assert.equal(room.memory.summary, '')
      assert.equal(room.chunks[0].summary, '기억')
      assert.equal(room.chunks[0].source, 'model')
      assert.equal((await get(upload)).headers.get('content-type'), 'image/webp')
      if (phase === 'resume') {
        await get('api/security/configure', {
          mode: 'windows',
          encryptData: true,
          rememberKeys: true,
          idleMinutes: 0,
          lockOnWindows: false,
        })
        const fresh = (await api('library')).settings
        await api('settings', { ...fresh, chat: { ...fresh.chat, apiKey: sampleKey } })
      }
      const security = await api('security/status')
      assert.equal(security.mode, 'windows')
      assert.equal(security.storedKeys, 1)
      const masked = (await api('library')).settings.chat.apiKey
      assert.ok(masked && masked !== sampleKey, 'Stored key must be masked after restart')
      if (phase === 'protected') {
        await get('api/security/forget', {})
        assert.equal((await api('security/status')).storedKeys, 0)
        assert.equal((await api('library')).settings.chat.apiKey, '')
        const password = randomBytes(16).toString('hex')
        await get('api/security/configure', {
          mode: 'password',
          password,
          encryptData: true,
          rememberKeys: false,
          idleMinutes: 0,
          lockOnWindows: true,
        })
        // Use the same notification as the Windows launcher without locking the test PC.
        launcher.child.stdin.write('lock\n')
        assert.equal(await command('status'), 'idle')
        assert.equal((await api('security/status')).state, 'locked')
        assert.equal((await fetch(base + galleryRoute, { headers: { origin, cookie } })).status, 423)
        await get('api/security/unlock', { password })
        assert.equal((await api('security/status')).state, 'ready')
        assert.equal((await api('library')).rooms[0].id, room.id)
      }
    }
    assert.equal(await command('status'), 'idle')
    if (phase === 'first') assert.equal(await command('stop'), 'stopping')
  } finally {
    launcher.child.stdin.end()
    assert.equal((await launcher.closed)[0], 0)
  }
  const free = createServer().listen(port, '127.0.0.1')
  await once(free, 'listening')
  await free[Symbol.asyncDispose]()
  if (phase !== 'first') {
    console.log(
      phase === 'resume'
        ? 'Windows encryption applied'
        : 'Restart, actors, expressions, credentials and lock verified',
    )
    return
  }
  const db = new DatabaseSync(join(dir, 'smoke-data', 'echo.sqlite'), { readOnly: true })
  try {
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check, 'ok')
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), [])
  } finally {
    db.close()
  }
  console.log('Launcher, session, upload, mock chat and memory verified')
}

const occupied = createServer()
try {
  await unpack()
  checkTray()
  occupied.listen(3321, '127.0.0.1')
  try {
    await once(occupied, 'listening')
  } catch (error) {
    if (!['EADDRINUSE', 'EACCES'].includes(error.code)) throw error
  }
  await check('first')
  if (occupied.listening) await occupied[Symbol.asyncDispose]()
  await check('resume')
  await check('protected')
} finally {
  if (occupied.listening) await occupied[Symbol.asyncDispose]()
  if (dirname(realpathSync(dir)) === temp) rmSync(dir, { recursive: true, force: true, maxRetries: 4 })
}
