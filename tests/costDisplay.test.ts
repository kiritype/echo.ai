import assert from 'node:assert/strict'
import test from 'node:test'
import { costDisplay, costDisplayError, defaultCostDisplay } from '../shared/models/costDisplay.ts'
import { costUsd, priceLabel } from '../shared/models/modelCatalog.ts'

test('a legacy profile shows won by default and distinguishes small charges, unknown prices and zero', () => {
  const { settings, money, detail } = costDisplay()
  assert.deepEqual(settings, { currency: 'KRW', exchangeRate: 1350, extraPercent: 0 })
  assert.equal(money(1), '1,350원')
  assert.equal(detail(0.1), '135원 ($0.1)')
  assert.equal(money(0.29), '392원')
  assert.equal(money(0), '0원')
  assert.equal(money(0.0006), '1원 미만')
  assert.equal(detail(1e-9), '1원 미만 ($0.00000001 미만)')
  for (const invalid of [undefined, NaN, Infinity, -1]) assert.equal(detail(invalid), '미확인')
})

test('surcharges affect only won display, including model prices and fractional exchange rates', () => {
  const rates = Object.freeze({ input: 2, output: 5, request: 0.1 })
  const usage = Object.freeze({ input: 0, output: 0 })
  const options = { ...defaultCostDisplay, exchangeRate: 1500, extraPercent: 10 }
  const { detail, money } = costDisplay(options)
  assert.equal(detail(costUsd(rates, usage)), '165원 ($0.1)')
  assert.equal(priceLabel(rates, money), '입력 3,300원 · 출력 8,250원 / 100만 · 요청당 165원')
  assert.equal(costDisplay({ ...options, exchangeRate: 1412.54, extraPercent: 3.42 }).money(1), '1,461원')
  const usd = costDisplay({ ...options, currency: 'USD' })
  assert.equal(usd.detail(costUsd(rates, usage)), '$0.1')
  assert.equal(usd.money(1), '$1')
  assert.equal(costUsd(rates, usage), 0.1)
})

test('rate and fee limits and precision are validated before saving or displaying previews', () => {
  for (const exchangeRate of [0, -1, 0.009, 1350.123, 1_000_000.01, NaN, Infinity]) {
    const invalid = { ...defaultCostDisplay, exchangeRate }
    assert.ok(costDisplayError(invalid))
    assert.equal(costDisplay(invalid).money(1), '1,350원')
  }
  for (const extraPercent of [-1, 0.001, 1000.01, NaN, Infinity]) {
    assert.ok(costDisplayError({ ...defaultCostDisplay, extraPercent }))
  }
  assert.equal(costDisplayError({ ...defaultCostDisplay, exchangeRate: 0.01 }), undefined)
  assert.equal(
    costDisplayError({ ...defaultCostDisplay, exchangeRate: 1_000_000, extraPercent: 1000 }),
    undefined,
  )
})
