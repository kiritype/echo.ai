import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createServer } from 'vite'
import { defaultIllustration } from '../labs/illustrations/config.ts'

test('the local ComfyUI controls follow the draft global switch and stay hidden on paired devices', async (t) => {
  const vite = await createServer({
    configFile: false,
    server: { middlewareMode: true, hmr: false, ws: false, watch: null },
    optimizeDeps: { noDiscovery: true },
  })
  t.after(() => vite.close())
  const { LabsPanel } = await vite.ssrLoadModule('/src/settings/labs/LabsPanel.tsx')
  const render = (draft: object, remote = false) =>
    renderToStaticMarkup(createElement(LabsPanel, { draft, remote }))
  const labs = { illustrations: true }
  const illustration = {
    ...defaultIllustration,
    port: 9234,
    checkpoint: 'example.safetensors',
    lora: 'paper.safetensors',
    positive: 'watercolor',
    width: 1536,
    height: 1024,
    mode: 'ai',
  }
  assert.doesNotMatch(render({ illustration }), /연결 확인|example\.safetensors|watercolor/)
  const remote = render({ labs, illustration }, true)
  assert.match(remote, /<input [^>]*id="lab-illustrations"[^>]*disabled/)
  assert.doesNotMatch(remote, /연결 확인|9234|example\.safetensors|watercolor/)
  assert.match(remote, /PC에서 설정/)
  const first = render({ labs })
  assert.match(first, /127\.0\.0\.1/)
  assert.match(first, /value="8188"/)
  assert.match(first, /연결 확인 후 선택/)
  assert.match(first, /aria-pressed="true">직접 생성/)
  assert.doesNotMatch(first, /영어 장면 태그|LoRA 강도/)
  const custom = render({ labs, illustration })
  assert.match(custom, /value="9234"/)
  assert.match(custom, /selected="">example\.safetensors/)
  assert.match(custom, /selected="">paper\.safetensors/)
  assert.match(custom, /LoRA 강도/)
  assert.match(custom, /watercolor/)
  assert.match(custom, /selected="">사용자 지정/)
  assert.match(custom, /<option disabled="">1088<\/option>/)
  assert.match(custom, /aria-pressed="true">AI 판단/)
  assert.match(custom, /영어 장면 태그/)
  const always = render({ labs, illustration: { ...illustration, mode: 'always' } })
  assert.match(always, /aria-pressed="true">매 답변/)
  assert.match(always, /답변의 첫 2,000자를 ComfyUI에/)
  assert.match(always, /작업 이력/)
  assert.match(first, /대화 모델과 함께 작성/)
  assert.doesNotMatch(first, /자동 생성 최소 간격|최대 입력 토큰/)
  const modelForm = render({
    labs,
    connections: [
      {
        id: 'test',
        name: '예제 서버',
        provider: 'custom',
        baseUrl: 'https://example.org/v1',
        apiKey: 'mock-key',
      },
    ],
    illustration: {
      ...illustration,
      minTurns: 3,
      rememberAppearance: true,
      promptModel: {
        source: 'custom',
        connectionId: 'test',
        model: 'extractor',
        maxInput: 500,
        maxOutput: 150,
      },
    },
  })
  assert.match(modelForm, /자동 생성 최소 간격/)
  assert.match(modelForm, /selected="">3턴/)
  assert.match(modelForm, /2턴 동안 그림 요청을 건너뜁니다/)
  assert.match(modelForm, /추정치/)
  assert.match(modelForm, /이미지 프롬프트 모델 ID/)
  assert.match(modelForm, /value="extractor"/)
  assert.match(modelForm, /최대 입력 토큰/)
  assert.match(modelForm, /최대 출력 토큰/)
  assert.match(modelForm, /인물 외형 태그 자동 저장/)
  assert.match(modelForm, /외부 전송에 동의/)
  assert.doesNotMatch(modelForm, /mock-key/)
})
