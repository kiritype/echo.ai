import assert from 'node:assert/strict'
import test from 'node:test'
import { createElement, type ElementType } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { Store } from '../server/storage/store.ts'
import { seeds } from '../server/storage/seeds.ts'

test('changing language updates settings, security and chat labels without changing saved values', async (ctx) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  ctx.after(() => vite.close())
  const load = (file: string) => vite.ssrLoadModule('/src/' + file)
  const { setPreference } = await load('i18n/index.ts')
  const { SettingsNavigation } = await load('settings/SettingsNavigation.tsx')
  const { ProtectionForm } = await load('settings/security/Protection.tsx')
  const { PairDevice } = await load('settings/security/RemoteAccess.tsx')
  const { RemoteAuth } = await load('settings/security/RemoteAuth.tsx')
  const { LabsPanel } = await load('settings/labs/LabsPanel.tsx')
  const { SessionPanel } = await load('chat/session/SessionPanel.tsx')
  const { RoomShortcuts } = await load('chat/session/RoomQuick.tsx')
  const { usageDate, UsageSummary } = await load('usage/UsageSummary.tsx')
  const { AnswerReceiptButton } = await load('chat/context/TokenReceipts.tsx')
  const { globalValues, roomValues, writeSettingsFile, parseSettingsFile } =
    await load('settings/settingsFile.ts')
  const { answerRequest } = await load('shared/api/api.ts')
  const render = (view: ElementType, props: Record<string, unknown>) =>
    renderToStaticMarkup(createElement(view, props))

  const store = new Store(':memory:')
  ctx.after(() => store.db.close())
  const bot = { ...seeds[0], title: 'Example', characters: [] }
  store.saveBot(bot)
  const room = store.start(bot)
  // These are also dictionary keys. They must remain literal in editable fields and requests.
  Object.assign(room.prefs, { userName: '저장', note: '연결 관리', searchMode: 'keyword' })
  const settings = store.settings
  settings.chat = { ...settings.chat, provider: 'google', baseUrl: '', model: 'gemini-4-carbon' }
  const before = JSON.stringify({ room, settings })
  const globalFile = writeSettingsFile('global', globalValues(settings))
  const roomFile = writeSettingsFile('room', roomValues(settings, room.prefs, bot.roomDefaults))
  const request = answerRequest(room, '저장 {{user}}')
  const panel = (active: string) => render(SessionPanel, { active, room, bot, settings })
  for (const [language, models, password, receipt] of [
    ['en', 'Model assignments', 'Protect with a password', 'Token receipt for this reply'],
    ['ja', 'モデル割り当て', 'パスワードで保護', 'この返信のトークン明細'],
    ['ko', '모델 배정', '비밀번호로 보호', '이 답변의 토큰 영수증'],
  ]) {
    setPreference(language)
    const day = '2026-01-02'
    assert.equal(usageDate(day), language === 'ko' ? day : language === 'en' ? '01/02/2026' : '2026/01/02')
    const summary = render(UsageSummary, {
      total: { requests: 2, reported: 1, reportedUsd: 0.01, estimated: 0, failed: 0, inputs: 1, input: 2000 },
    })
    assert.ok(summary.includes('2,000'))
    assert.ok(
      summary.includes(language === 'ko' ? '1건 기준' : language === 'en' ? 'Based on 1 request' : '1件分'),
    )
    assert.doesNotMatch(summary, /1 requests|NaN|undefined/)
    const navigation = render(SettingsNavigation, { tab: 'models' })
    assert.match(navigation, /<a href="\/#settings\/models"[^>]*aria-current="page"/)
    assert.ok(navigation.includes(models + '</a>'))
    const protection = render(ProtectionForm, { status: { state: 'setup', windows: true } })
    assert.ok(protection.includes(password))
    const phone = render(PairDevice, { otpEnabled: true })
    assert.match(phone, /autocomplete="one-time-code"/i)
    const warning = render(RemoteAuth, {
      view: { authError: '외부 접속 설정을 읽을 수 없습니다. 백업에서 복원하거나 설정을 초기화하세요.' },
    })
    assert.match(warning, /role="alert"[^>]*>[^<]+</)
    const labs = render(LabsPanel, { draft: settings })
    assert.match(labs, /id="lab-namesakes"/)
    const shortcuts = render(RoomShortcuts, { room, settings })
    assert.match(shortcuts, /data-target="searchChat"/)
    const button = render(AnswerReceiptButton, { latest: true, lore: { count: 12, linked: 3, excluded: 2 } })
    assert.ok(button.includes('aria-label="' + receipt))
    assert.match(button, /aria-label="[^"]*12[^"]*3[^"]*2/)
    if (language !== 'ko') {
      assert.doesNotMatch(navigation + protection + phone + warning + labs + shortcuts + button, /[가-힣]/)
    }
    assert.match(panel('persona'), /value="저장"/)
    assert.match(panel('notes'), />연결 관리<\/textarea>/)
    assert.equal(writeSettingsFile('global', globalValues(settings)), globalFile)
    assert.equal(writeSettingsFile('room', roomValues(settings, room.prefs, bot.roomDefaults)), roomFile)
    assert.equal(parseSettingsFile('room', roomFile).searchMode, 'keyword')
    assert.deepEqual(answerRequest(room, '저장 {{user}}'), request)
    assert.equal(JSON.stringify({ room, settings }), before)
  }
})
