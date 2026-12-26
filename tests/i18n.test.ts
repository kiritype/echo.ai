import test from 'node:test'
import assert from 'node:assert/strict'
import {
  resolveLanguage,
  locale,
  t,
  localizeMessage,
  setPreference,
  preference,
  startLanguage,
} from '../src/i18n/index.ts'
import { costDisplay } from '../shared/models/costDisplay.ts'

test('automatic language follows the first supported browser language and falls back to Korean', () => {
  assert.equal(resolveLanguage('auto', ['fr', 'ja-JP', 'ko-KR']), 'ja')
  assert.equal(resolveLanguage('auto', ['en_GB', 'ja']), 'en')
  assert.equal(resolveLanguage('auto', ['ko', 'en-US']), 'ko')
  assert.equal(resolveLanguage('auto', ['es', 'enough']), 'ko')
  assert.equal(resolveLanguage('auto', []), 'ko')
  assert.equal(resolveLanguage('ja', ['en-US']), 'ja')
})

test('browser changes apply only to automatic selection and manual selection survives reopening', (context) => {
  const saved = new Map<string, string>()
  const browser = Object.assign(new EventTarget(), {
    navigator: { languages: ['de-DE', 'ja-JP'], language: 'en-US' },
    localStorage: {
      getItem: (key: string) => saved.get(key) ?? null,
      setItem: (key: string, value: string) => saved.set(key, value),
    },
  })
  const root = { lang: '' }
  const page = { documentElement: root, title: 'Echo AI · 캐릭터 채팅' }
  Object.assign(globalThis, { window: browser, document: page })
  let dispose = startLanguage()
  context.after(() => {
    dispose()
    Reflect.deleteProperty(globalThis, 'window')
    Reflect.deleteProperty(globalThis, 'document')
    setPreference('ko')
  })
  assert.equal(root.lang, 'ja')
  assert.equal(page.title, 'Echo AI · キャラクターチャット')
  browser.navigator.languages = ['en-CA']
  browser.dispatchEvent(new Event('languagechange'))
  assert.equal(root.lang, 'en')
  assert.equal(page.title, 'Echo AI · Character Chat')
  setPreference('ko')
  browser.navigator.languages = ['ja']
  browser.dispatchEvent(new Event('languagechange'))
  assert.equal(root.lang, 'ko')
  assert.equal(page.title, 'Echo AI · 캐릭터 채팅')
  dispose()
  dispose = startLanguage()
  assert.equal(preference(), 'ko')
  assert.equal(root.lang, 'ko')
  setPreference('auto')
  assert.equal(root.lang, 'ja')
  browser.navigator.languages = []
  browser.dispatchEvent(new Event('languagechange'))
  assert.equal(root.lang, 'en')
  dispose()
  browser.localStorage.getItem = () => 'invalid'
  dispose = startLanguage()
  assert.equal(preference(), 'auto')
  dispose()
  browser.localStorage.getItem = browser.localStorage.setItem = () => {
    throw Error('Storage unavailable')
  }
  dispose = startLanguage()
  setPreference('ja')
  assert.equal(root.lang, 'ja')
})

test('changing the interface language keeps input values intact, including template syntax', () => {
  setPreference('en')
  assert.equal(preference(), 'en')
  assert.equal(locale(), 'en-US')
  assert.equal(t('settings.displayLanguage'), 'Display language')
  assert.equal(t('program.followBrowserLanguage'), 'Follow browser settings')
  assert.equal(t('common.modelName', '이름 $& {0}'), 'Model 이름 $& {0}')
  setPreference('ja')
  assert.equal(t('settings.displayLanguage'), '表示言語')
  assert.equal(t('program.followBrowserLanguage'), 'ブラウザーの設定に従う')
  assert.equal(locale(), 'ja-JP')
  setPreference('ko')
  assert.equal(t('settings.displayLanguage'), '표시 언어')
  assert.equal(t('common.modelName', '미리보기'), '모델 미리보기')
})

test('semantic IDs remain separate from legacy text and values that happen to look like keys', () => {
  try {
    setPreference('en')
    assert.equal(t('common.save'), 'Save')
    assert.equal(t('chat.send'), 'Send')
    assert.equal(localizeMessage('저장'), '저장')
    assert.equal(localizeMessage('common.save'), 'common.save')
    assert.equal(t('common.modelName', 'chat.send'), 'Model chat.send')
    assert.equal(localizeMessage('캐릭터 · common.save'), 'Character · common.save')
    assert.equal(
      localizeMessage('이름이나 호출어가 겹쳐 함께 등장할 수 있습니다. 저장'),
      t('library.triggerConflictPrefix') + '저장',
    )
    assert.equal(localizeMessage('Unknown provider detail'), 'Unknown provider detail')
    assert.equal(localizeMessage(undefined), undefined)
    assert.equal(localizeMessage(null), null)
  } finally {
    setPreference('ko')
  }
})

test('job failures, saved history and validation details use the viewing device language', () => {
  setPreference('en')
  const failure = localizeMessage(
    '대화는 저장했습니다. 기억 갱신 실패 · Google AI Studio 오류 (403). API 키를 확인하세요.',
  )
  assert.match(failure, /Google AI Studio error \(403\)\. Check the API key\./)
  assert.doesNotMatch(failure, /[가-힣]/)
  assert.match(localizeMessage('모델 요약 · 메시지 23개까지'), /23/)
  assert.doesNotMatch(localizeMessage('모델 요약 · 메시지 23개까지'), /[가-힣]/)
  assert.equal(localizeMessage('캐릭터 · 전체 설정'), 'Character · 전체 설정')
  assert.equal(
    localizeMessage('기억 입력 공간이 부족합니다. 총 출력 한도를 낮춰 주세요.'),
    'Not enough input space for Memory. Lower the total output limit.',
  )
  assert.equal(
    localizeMessage(
      'OpenRouter 오류 (429). 요청이 제한되었습니다. 23초 후 다시 시도하세요. 계속되면 무료 모델 한도와 제공업체 혼잡 여부를 확인하세요.',
    ).includes('23 seconds'),
    true,
  )
  setPreference('ja')
  assert.equal(
    localizeMessage('items.2.name 이름이나 제목이 비어 있습니다.'),
    'items.2.name 名前またはタイトルを入力してください。',
  )
  assert.equal(t('error.provider.invalidKey'), 'API キーを確認してください。')
  setPreference('ko')
})

test('changing the language keeps the currency, amounts and recorded exchange rate', () => {
  const rates = { currency: 'KRW' as const, exchangeRate: 1400, extraPercent: 10 }
  for (const [lang, expected] of [
    ['en', '1,540 KRW'],
    ['ko', '1,540원'],
    ['ja', '1,540ウォン'],
  ] as const) {
    setPreference(lang)
    const display = costDisplay(rates, t, locale())
    assert.deepEqual(display.settings, rates)
    assert.equal(display.money(1), expected)
    assert.equal(costDisplay({ ...rates, currency: 'USD' }, t, locale()).money(1), '$1')
  }
  setPreference('ko')
})
