import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import type { Room, Settings } from '../shared/types.ts'
import { answerRequest } from '../src/shared/api/api.ts'

const room = {
  id: 'demo',
  updated: 123,
  count: 5,
  messageIds: ['scene', 'first', 'second', 'question', 'target'],
  messages: ['assistant', 'user', 'assistant', 'user', 'assistant'].map((role) => ({ role, content: role })),
  prefs: { maxTokens: 500, historyTurns: 8 },
} as Room

test('preview and send distinguish a new message from retries with or without instructions', () => {
  const payload = (guidance?: string) =>
    JSON.parse(JSON.stringify(answerRequest(room, '다음 초안', guidance)))
  assert.deepEqual(payload(), { content: '다음 초안', retry: false, baseUpdated: 123 })
  assert.deepEqual(payload('  '), { content: '', retry: true, retryMessageId: 'target', baseUpdated: 123 })
  assert.deepEqual(payload('  자세히  '), { ...payload(''), retryGuidance: '자세히' })
})

test('an inline choice travels with send and continue, never with a reroll', () => {
  const choice = { answerId: 'target', inputId: 'question', versionId: 'a', expectedVersionId: 'c' }
  const selected = { ...room, answerVersions: { target: { id: 'c', ordinal: 3, total: 3 } } }
  for (const continuation of [false, true]) {
    const body = answerRequest(selected, 'next', undefined, [], continuation, choice)
    assert.deepEqual(body.answerSelection, choice)
    assert.equal(body.baseUpdated, room.updated)
  }
  const retry = answerRequest(selected, '', '', [], false, choice)
  assert.equal(retry.answerSelection, undefined)
  assert.equal(retry.retryVersionId, 'c')
})

test('version controls appear only below a saved reply with multiple versions', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { MessageList, DraftAnswer } = await vite.ssrLoadModule('/src/chat/messages/MessageList.tsx')
  const { displayAnswer } = await vite.ssrLoadModule('/src/chat/messages/AnswerVersions.tsx')
  const { chatProgress } = await vite.ssrLoadModule('/src/chat/ChatStatus.tsx')
  const bot = { title: '작품', components: [], images: [] }
  function render(total: number, draft?: string, withHistory = false) {
    const saved = {
      ...room,
      answerVersions: {
        target: { id: 'version', ordinal: total, total },
        ...(withHistory && { second: { id: 'confirmed', ordinal: 2, total: 3 } }),
      },
    }
    const job =
      draft === undefined ? undefined : { kind: 'retry', baseCount: room.count, stage: 'answer', text: draft }
    const progress = chatProgress(saved, job, {}, false, '')
    const list = renderToStaticMarkup(
      createElement(MessageList, {
        room: saved,
        bot,
        progress,
        actions: {},
        highlight: {},
        retryInput: {},
        onceIds: [],
      }),
    )
    return list + renderToStaticMarkup(createElement(DraftAnswer, { progress, bot, prefs: saved.prefs }))
  }
  for (const html of [render(1), render(1, ''), render(2, ''), render(2, '작성 중')]) {
    assert.doesNotMatch(html, /answer-pager|answer-prior/)
  }
  const saved = render(2)
  assert.equal(saved.match(/class="answer-pager"/g)?.length, 1)
  const last = saved.slice(saved.lastIndexOf('<article'))
  assert.match(last, /class="turn assistant".*echo-rich.*answer-pager.*2 \/ 2/s)
  assert.match(last, /turn-actions.*answer-pager/s)
  assert.doesNotMatch(last, /answer-version-line|현재 답변|이 답변 사용|<dialog/)
  assert.match(last, /aria-label="이전 답변 버전" aria-disabled="false"/)
  assert.match(last, /aria-label="다음 답변 버전" aria-disabled="true"/)

  const transcript = render(2, undefined, true)
  const past = transcript.slice(transcript.indexOf('id="turn-2"'), transcript.indexOf('id="turn-3"'))
  assert.doesNotMatch(past, /이전 답변 버전|다음 답변 버전/)
  assert.match(past, /aria-label="답변 버전 보기 · 확정 2 \/ 3" aria-haspopup="dialog"/)
  assert.match(past, />2 \/ 3<\/button>/)
  assert.match(transcript.slice(transcript.indexOf('id="turn-4"')), /이전 답변 버전/)

  const current = { id: 'c', ordinal: 3, total: 3 }
  const stored = {
    ...room,
    answerVersions: { target: current },
    turnAssets: { 4: [{ path: 'c' }] },
    searchAttributions: { second: { sources: [] }, target: { sources: [] } },
    lastAnswerLore: { count: 1, linked: 0, excluded: 0 },
  }
  const version = {
    id: 'a', ordinal: 1, total: 3, content: 'Previous reply', assets: [{ path: 'a' }],
    lore: { count: 4, linked: 1, excluded: 2 },
  }
  const view = displayAnswer(stored, { current, version, position: 4 })
  assert.equal(view.messages[4].content, version.content)
  assert.equal(view.answerVersions.target.id, 'a')
  assert.deepEqual(view.lastAnswerLore, version.lore)
  assert.deepEqual(view.turnAssets[4], version.assets)
  assert.deepEqual(Object.keys(view.searchAttributions), ['second'])
  assert.equal(stored.messages[4].content, 'assistant')
  assert.equal(stored.answerVersions.target.id, 'c')
  assert.equal(stored.turnAssets[4][0].path, 'c')
  assert.ok(stored.searchAttributions.target)
  assert.equal(displayAnswer(stored, { current: { ...current, id: 'stale' }, version, position: 4 }), stored)
  const history = { ...stored, answerVersions: { ...stored.answerVersions, second: current } }
  assert.equal(displayAnswer(history, { current, version, position: 2 }), history)
})

test('an earlier reply opens for reading and branching without edit or replacement actions', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { AnswerHistory } = await vite.ssrLoadModule('/src/chat/messages/AnswerHistory.tsx')
  const html = renderToStaticMarkup(
    createElement(AnswerHistory, {
      room,
      bot: { title: '작품', components: [], images: [] },
      preview: {
        updated: room.updated,
        inputId: 'first',
        position: 2,
        current: { id: 'confirmed', ordinal: 2, total: 3 },
        version: { id: 'alt', ordinal: 1, total: 3, content: 'Saved alternative', assets: [] },
      },
    }),
  )
  assert.match(html, /<dialog[^>]*aria-label="답변 버전"/)
  assert.match(html, /이 방에서 확정한 답변은 2번입니다/)
  assert.match(html, /1 \/ 3/)
  assert.match(html, /이전 답변 버전" aria-disabled="true"/)
  assert.match(html, /다음 답변 버전" aria-disabled="false"/)
  assert.match(html, /이 답변에서 분기/)
  assert.match(html, /영수증/)
  assert.doesNotMatch(html, /<textarea|이 답변 사용|답변 수정|다시 생성/)
})

test('retry form, estimates, and one-request history confirmation stay separate from the next draft', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { RetryPanel, HistoryWarning } = await vite.ssrLoadModule('/src/chat/messages/RetryPanel.tsx')
  const { ContextStats } = await vite.ssrLoadModule('/src/chat/context/ContextPreview.tsx')
  const { ModelBudget } = await vite.ssrLoadModule('/src/settings/models/ModelBudget.tsx')
  const card = renderToStaticMarkup(
    createElement(ModelBudget, {
      info: { contextWindow: 4096, maxOutput: 3686, rates: { input: 0, output: 0, request: 0.04 } },
      input: 1024,
      output: 3072,
      local: false,
      change: () => {},
    }),
  )
  assert.match(card, /3,686/)
  assert.match(card, /3,072/)
  assert.match(card, /요청당/)
  assert.match(card, /54원 \(\$0\.04\)/)
  const { InputBudget } = await vite.ssrLoadModule('/src/chat/context/InputBudget.tsx')
  const { CostDisplayProvider } = await vite.ssrLoadModule('/src/shared/ui/CostDisplay.tsx')
  const slider = (info: object, local = false, currency = 'KRW') =>
    renderToStaticMarkup(
      createElement(
        CostDisplayProvider,
        {
          value: { currency, exchangeRate: 1350, extraPercent: 0 },
        },
        createElement(InputBudget, {
          info,
          input: 16384,
          output: 8000,
          local,
          change: () => {},
        }),
      ),
    )
  const shared = slider({ contextWindow: 1048576, rates: { input: 4 } })
  assert.match(shared, /max="1040576"/)
  assert.match(shared, /value="16384"/)
  assert.match(shared, /실제 전송량/)
  assert.match(shared, /88원/)
  assert.match(slider({ contextWindow: 1048576, rates: { input: 4 } }, false, 'USD'), /\$0\.065536/)
  assert.match(slider({ maxInput: 200000 }), /max="200000"/)
  assert.match(slider({}, true), /disabled/)
  assert.match(slider({}, true), /메모리 사용량/)
  const { submitJob, putDraft, getDraft, protectDrafts } = await vite.ssrLoadModule('/src/app/jobs.tsx')
  const settings = { chat: { model: 'example', provider: 'openrouter' }, contextSize: 8000 } as Settings
  const panel = (guidance: string) =>
    renderToStaticMarkup(createElement(RetryPanel, { room, settings, guidance }))
  const empty = panel('   ')
  assert.match(empty, /2턴 답변 다시 생성/)
  assert.match(empty, /그대로 다시 생성/)
  assert.match(empty, /외부 모델/)
  assert.match(empty, /maxLength="1000"/i)
  assert.match(panel('방향'), /지침 적용 후 다시 생성/)
  const quote = (spec: object) => renderToStaticMarkup(createElement(ContextStats, { settings, room, spec }))
  const estimate = quote({
    estimatedTokens: 1024,
    historyIncluded: 1,
    historyAvailable: 2,
    inputLimit: 4500,
    estimatedInputCostUsd: 0,
  })
  assert.match(estimate, /직전 대화 1\/2쌍 포함/)
  assert.match(estimate, /4,500토큰/)
  assert.match(estimate, /입력 0원 \(\$0\)/)
  assert.match(estimate, /합계 미확인/)
  const warning = renderToStaticMarkup(createElement(HistoryWarning, { settings, tokens: 1234 }))
  assert.match(warning, /1,234토큰/)
  assert.match(warning, /이번만 이전 대화 없이 진행/)
  assert.match(warning, /입력 한도 조정/)
  assert.match(warning, /취소/)

  const requests: Record<string, unknown>[] = []
  const oldFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = oldFetch
  })
  globalThis.fetch = async (_url, options) => {
    const body = JSON.parse(String(options?.body))
    requests.push(body)
    if (!body.allowNoHistory)
      return Response.json({ error: '한도 부족', historyShortfall: 1234 }, { status: 409 })
    return Response.json({
      id: body.jobId,
      roomId: 'demo',
      kind: 'retry',
      stage: 'stopped',
      saved: false,
      started: 1,
    })
  }
  protectDrafts(true, false)
  putDraft('demo', '다음 초안')
  await assert.rejects(submitJob(room, 'retry', '', { retryGuidance: ' 지침 ' }), { historyShortfall: 1234 })
  assert.equal(requests.length, 1)
  assert.equal(requests[0].retryGuidance, '지침')
  assert.equal(requests[0].retryMessageId, 'target')
  assert.equal(requests[0].allowNoHistory, undefined)
  assert.equal(getDraft('demo').value, '다음 초안')
  await submitJob(room, 'retry', '', { retryGuidance: '지침', allowNoHistory: true })
  assert.equal(requests[1].allowNoHistory, true)
  assert.equal(getDraft('demo').value, '다음 초안')
  await assert.rejects(submitJob(room, 'send', '새 대사', { retryGuidance: '사용하지 않음' }), {
    historyShortfall: 1234,
  })
  assert.equal(requests.length, 3)
  assert.equal(requests[2].retryGuidance, undefined)
  assert.equal(requests[2].retryMessageId, undefined)
  assert.equal(requests[2].allowNoHistory, undefined)
  assert.equal(getDraft('demo').value, '새 대사')
  assert.equal(getDraft('demo').pending, undefined)
  protectDrafts(true, true)
  assert.equal(getDraft('demo').value, '')
})

test('one-off turns follow the current tab and room until the chosen answer is saved', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { setOnceRecall, submitJob, protectDrafts } = await vite.ssrLoadModule('/src/app/jobs.tsx')
  const oldFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = oldFetch
  })
  const payloads: (string[] | undefined)[] = []
  let saved = false
  globalThis.fetch = async (url, options) => {
    const body = JSON.parse(String(options?.body))
    payloads.push(body.onceIds)
    const roomId = String(url).includes('/other/') ? 'other' : room.id
    const kind = String(url).endsWith('summarize') ? 'summary' : body.retry ? 'retry' : 'send'
    return Response.json({
      id: body.jobId,
      roomId,
      kind,
      saved,
      started: payloads.length,
      stage: saved ? 'failed' : 'stopped',
      issue: saved ? '기억 갱신 실패' : '중단됨',
    })
  }
  protectDrafts(true, false)
  setOnceRecall(room, ['second'])
  await submitJob({ ...room, id: 'other' }, 'send', '다른 방')
  await submitJob(room, 'summary')
  await submitJob(room, 'retry')
  saved = true
  await submitJob(room, 'send', '이어서')
  await submitJob(room, 'send', '그다음')
  assert.deepEqual(payloads, [undefined, undefined, ['second'], ['second'], undefined])
  setOnceRecall(room, ['second'])
  const messages = room.messages.map((m, i) => (i === 2 ? { ...m, content: '수정된 답변' } : m))
  await submitJob({ ...room, messages }, 'send', '변경 후')
  assert.equal(payloads.at(-1), undefined)
  setOnceRecall(room, ['second'])
  protectDrafts(true, true)
  await submitJob(room, 'retry')
  assert.equal(payloads.at(-1), undefined)
})

test('draft recovery follows the same room and request without replacing subsequent edits', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { submitJob, getDraft, putDraft, resolveDraft, getRetryDraft, putRetryDraft, protectDrafts, checkAnswer } =
    await vite.ssrLoadModule('/src/app/jobs.tsx')
  const oldFetch = globalThis.fetch
  t.after(() => {
    globalThis.fetch = oldFetch
    protectDrafts(true, true)
  })
  protectDrafts(true, false)
  const original = '  전송한 문장\n'
  await t.test('restore a draft choice only for its original reply until saved or locked', async () => {
    const { draftChoice, rememberDraftChoice } = await vite.ssrLoadModule('/src/app/jobs.tsx')
    const selected = { ...room, answerVersions: { target: { id: 'c', ordinal: 3, total: 3 } } }
    const choice = { expectedVersionId: 'c', ordinal: 2 }
    rememberDraftChoice(room.id, choice)
    assert.equal(draftChoice(selected), undefined)
    putDraft(room.id, original)
    assert.deepEqual(draftChoice(selected), { position: 4, answerId: 'target', ...choice })
    assert.equal(draftChoice({ ...selected, id: 'other' }), undefined)
    assert.equal(draftChoice({ ...selected, answerVersions: { target: { id: 'd', ordinal: 4, total: 4 } } }), undefined)
    putDraft(room.id, original, 'attempt')
    globalThis.fetch = async () => Response.json({ status: 'failed' })
    await checkAnswer(room.id, 'attempt')
    assert.equal(draftChoice(selected).ordinal, 2)
    putDraft(room.id, original, 'again')
    putDraft(room.id, 'next')
    globalThis.fetch = async () => Response.json({ status: 'saved' })
    await checkAnswer(room.id, 'again')
    assert.equal(getDraft(room.id).value, 'next')
    assert.equal(draftChoice(selected), undefined)
    rememberDraftChoice(room.id, choice)
    protectDrafts(true, true)
    assert.equal(draftChoice(selected), undefined)
  })
  await t.test('a second draft survives stop, retry, reconnect and lock transitions for its own room', async () => {
    let status = 'failed'
    globalThis.fetch = async (_, options) => {
      assert.equal(options?.body, undefined)
      return Response.json({ status })
    }
    putDraft('room-a', original, 'stopped')
    putDraft('room-a', '다음')
    putDraft('room-b', '별개')
    assert.equal(getDraft('room-a').value, original)
    assert.equal(getDraft('room-a').next, '다음')
    assert.equal(getDraft('room-a').pending, 'stopped')
    await checkAnswer('room-a', 'stopped')
    assert.equal(getDraft('room-a').value, '다음')
    assert.deepEqual(getDraft('room-a').retained, [original])
    resolveDraft('room-a', original, true)
    assert.equal(getDraft('room-a').value, original)
    assert.deepEqual(getDraft('room-a').retained, ['다음'])
    putDraft('room-a', original, 'new')
    putDraft('room-a', '새로운 초안')
    status = 'saved'
    await checkAnswer('room-a', 'new')
    assert.equal(getDraft('room-a').value, '새로운 초안')
    assert.deepEqual(getDraft('room-a').retained, ['다음'])
    resolveDraft('room-a', '다음', false)
    assert.deepEqual(getDraft('room-a').retained, [])
    assert.equal(getDraft('room-b').value, '별개')
    putDraft('room-a', '메시지', 'before-lock')
    putDraft('room-a', '작성 중')
    protectDrafts(true, true)
    await checkAnswer('room-a', 'before-lock')
    assert.deepEqual(getDraft('room-a'), { value: '' })
    assert.deepEqual(getDraft('room-b'), { value: '' })
  })
  await t.test(
    'a continued turn never replaces an empty or subsequently edited draft with generated input',
    async () => {
      const { continueText } = await vite.ssrLoadModule('/src/chat/continuation.ts')
      const { setPreference } = await vite.ssrLoadModule('/src/i18n/index.ts')
      for (const [language, prompt] of [
        ['en', 'Continue the story.'],
        ['ja', 'このまま物語を続ける。'],
        ['ko', '이어서 계속 진행한다'],
      ]) {
        setPreference(language)
        assert.equal(continueText({}), prompt)
        assert.equal(continueText({ continuePrompt: '  다음 장면  ' }), '다음 장면')
        for (const edit of [undefined, '새 문장']) {
          putDraft(room.id, ' \n')
          let respond!: (reply: Response) => void
          globalThis.fetch = (_url, options) => {
            const body = JSON.parse(String(options?.body))
            assert.equal(body.continuation, true)
            assert.equal(body.content, prompt)
            assert.equal(body.retry, false)
            return new Promise<Response>((resolve) => {
              respond = resolve
            })
          }
          const sent = submitJob(room, 'send', prompt, { continuation: true })
          assert.ok(getDraft(room.id).pending)
          assert.equal(getDraft(room.id).value, ' \n')
          if (edit) putDraft(room.id, edit)
          respond(Response.json({ error: '한도 부족', historyShortfall: 80 }, { status: 409 }))
          await assert.rejects(sent, /한도 부족/)
          assert.equal(getDraft(room.id).value, edit ?? ' \n')
          assert.equal(getDraft(room.id).pending, undefined)
        }
      }
    },
  )
  for (const key of ['historyShortfall', 'pinShortfall']) {
    await t.test('late ' + key + ' restores only an untouched draft, including whitespace', async () => {
      for (const edit of [undefined, '새 문장', '', original]) {
        let respond!: (reply: Response) => void
        globalThis.fetch = (_url, options) => {
          assert.equal(JSON.parse(String(options?.body)).content, original.trim())
          return new Promise<Response>((resolve) => {
            respond = resolve
          })
        }
        const sent = submitJob(room, 'send', original)
        assert.ok(getDraft(room.id).pending)
        if (edit !== undefined) putDraft(room.id, edit)
        respond(Response.json({ error: '한도 부족', [key]: 80 }, { status: 409 }))
        await assert.rejects(sent, /한도 부족/)
        assert.equal(getDraft(room.id).value, edit ?? original)
        assert.equal(getDraft(room.id).pending, undefined)
      }
    })
  }
  await t.test('a reconnect only reads status and leaves unknown sends pending for a choice', async () => {
    let status = 'unknown'
    globalThis.fetch = async (url, options) => {
      assert.equal(options?.body, undefined)
      assert.equal(String(url), '/api/jobs?roomId=demo&jobId=old')
      return Response.json({ status })
    }
    putDraft(room.id, original, 'old')
    assert.equal(await checkAnswer(room.id, 'old'), 'unknown')
    assert.equal(getDraft(room.id).pending, 'old')
    status = 'failed'
    await checkAnswer(room.id, 'old')
    assert.equal(getDraft(room.id).pending, undefined)
    assert.equal(getDraft(room.id).value, original)
    status = 'saved'
    putDraft(room.id, original, 'old')
    await checkAnswer(room.id, 'old')
    assert.equal(getDraft(room.id).value, '')
    putDraft(room.id, original, 'old')
    const resolving = checkAnswer(room.id, 'old')
    putDraft(room.id, original, 'new')
    await resolving
    assert.equal(getDraft(room.id).value, original)
    assert.equal(getDraft(room.id).pending, 'new')
  })
  await t.test(
    'retry guidance is scoped to a room and both exact messages until saved or discarded',
    async () => {
      const other = { ...room, id: 'other' }
      putRetryDraft(room, '첫 지침')
      putRetryDraft(other, '다른 지침')
      assert.equal(getRetryDraft({ ...room, updated: 124 }).text, '첫 지침')
      assert.equal(getRetryDraft(other).text, '다른 지침')
      for (const position of [3, 4]) {
        const messages = room.messages.map((m, i) => (i === position ? { ...m, content: '편집' } : m))
        const messageIds = room.messageIds!.map((id, i) => (i === position ? 'replacement' : id))
        assert.equal(getRetryDraft({ ...room, messages }), undefined)
        assert.equal(getRetryDraft({ ...room, messageIds }), undefined)
      }
      let saved = false
      globalThis.fetch = async (_url, options) => {
        const body = JSON.parse(String(options?.body))
        return Response.json({
          id: body.jobId,
          roomId: room.id,
          kind: 'retry',
          stage: saved ? 'done' : 'stopped',
          started: saved ? 2 : 1,
          saved,
        })
      }
      await submitJob(room, 'retry', '', { retryGuidance: '첫 지침' })
      assert.equal(getRetryDraft(room).text, '첫 지침')
      saved = true
      await submitJob(room, 'retry', '', { retryGuidance: '첫 지침' })
      assert.equal(getRetryDraft(room), undefined)
      assert.equal(getRetryDraft(other).text, '다른 지침')
      putRetryDraft(other)
      assert.equal(getRetryDraft(other), undefined)
      putRetryDraft(room, '잠금 전')
      protectDrafts(true, true)
      assert.equal(getRetryDraft(room), undefined)
    },
  )
})
