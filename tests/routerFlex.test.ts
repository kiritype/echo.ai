import assert from 'node:assert/strict'
import test from 'node:test'
import { routerFlexDetail, routerFlexIndex } from '../server/models/routerFlex.ts'

const id = 'google/gemini-3.8-flash'
const pricing = {
  prompt: '0.000000375',
  completion: '1.875e-6',
  input_cache_read: '0.0000000375',
  internal_reasoning: '0.000001875',
  discount: 0.5,
}
const flex = { model_id: id, service_tier: 'flex', status: 0, pricing }
const rates = { input: 0.375, output: 1.875, cacheRead: 0.0375, reasoning: 1.875 }
const detail = (...endpoints: unknown[]) => routerFlexDetail({ data: { id, endpoints } }, id)

test('the ZDR index only discovers active Flex endpoints and never applies a promotion twice', () => {
  const index = routerFlexIndex({
    data: [
      null,
      { ...flex, model_id: 'bad/../id' },
      { ...flex, model_id: 'one/standard', service_tier: null },
      { ...flex, model_id: 'one/priority', service_tier: 'priority' },
      { ...flex, model_id: 'one/offline', status: -5 },
      { ...flex, model_id: 'one/unknown', pricing: { prompt: '-1', completion: '-1' } },
      flex,
      { ...flex, status: undefined },
    ],
  })
  assert.deepEqual(
    [...index],
    [
      ['one/unknown', {}],
      [id, { rates }],
    ],
  )
  assert.deepEqual(routerFlexIndex({ data: {} }), new Map())
  assert.deepEqual(detail(flex, { ...flex, service_tier: null }), { supported: true, rates })
})

test('endpoint detail distinguishes unsupported models from missing or unrelated data', () => {
  assert.deepEqual(detail(), { supported: false })
  assert.deepEqual(detail({ ...flex, service_tier: null }, { ...flex, status: -2 }), { supported: false })
  assert.deepEqual(detail({ ...flex, pricing: undefined }), { supported: true })
  assert.equal(routerFlexDetail({ data: { id } }, id), undefined)
  assert.equal(detail(null), undefined)
  assert.equal(detail({ model_id: id, pricing }), undefined)
  assert.equal(detail({ ...flex, model_id: 'other/model' }), undefined)
  const dated = id + '-20260902'
  const response = { data: { id, endpoints: [{ ...flex, name: 'Google AI Studio | ' + dated }] } }
  assert.deepEqual(routerFlexDetail(response, dated), { supported: true, rates })
  for (const other of [id + ':free', id + ':floor', id + '-20260903', 'google/other'])
    assert.equal(routerFlexDetail(response, other), undefined)
})

test('variable Flex rates never use an arbitrary provider or silently lose pricing conditions', () => {
  const higher = { ...flex, pricing: { ...pricing, input_cache_read: '0.000000075' } }
  const variable = { rates: { variable: true } }
  assert.deepEqual(routerFlexIndex({ data: [higher, flex, higher] }).get(id), variable)
  assert.deepEqual(detail(flex, higher), { supported: true, ...variable })
  assert.deepEqual(detail(flex, { ...flex, pricing: null }), { supported: true, ...variable })
  const overrides = [{ min_prompt_tokens: 272000, prompt: '0.00000075' }]
  assert.deepEqual(detail({ ...flex, pricing: { ...pricing, overrides } }), {
    supported: true,
    rates: { ...rates, variable: true },
  })
})
