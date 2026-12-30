import assert from 'node:assert/strict'
import test from 'node:test'
import type { ModelConnection } from '../shared/types.ts'
import {
  canRefreshModels,
  modelPickerRows,
  toggleModelFavorite,
} from '../src/settings/models/modelPickerRows.ts'

const a: ModelConnection = { id: 'a', name: 'Studio A', provider: 'google', apiKey: 'test', baseUrl: '' }
const b: ModelConnection = { ...a, id: 'b', name: 'Studio B' }
const first = { connectionId: a.id, model: 'same-id' }
const second = { connectionId: b.id, model: 'same-id' }

test('model stars use the connection/model pair and never copy route or catalog information', () => {
  const original = [first]
  const fromConnection = { ...b, ...second, info: { maxOutput: 1234 } }
  const both = toggleModelFavorite(original, fromConnection)
  assert.deepEqual(both, [first, second])
  assert.deepEqual(toggleModelFavorite(both, first), [second])
  assert.deepEqual(original, [first])
})

test('global model browsers search current, starred, recent, cached and live models without duplicates', () => {
  const saved = {
    modelFavorites: [first, second],
    recentModels: [first, { ...first, model: 'recent-id' }],
    modelCatalog: [{ ...first, model: 'cached-id', info: { maxOutput: 1234 } }],
  }
  const live = [{ id: first.model }, { id: 'live-id', name: 'Display Name' }]
  const current = [{ ...first, model: 'room-id' }]
  const search = (term: string) => modelPickerRows(saved, a, current, live, true, term).map(({ ref }) => ref)
  assert.deepEqual(search('Studio_A'), [
    current[0],
    first,
    saved.recentModels[1],
    { ...first, model: 'live-id' },
    { ...first, model: 'cached-id' },
  ])
  assert.deepEqual(search('display.name'), [{ ...first, model: 'live-id' }])
  assert.deepEqual(search('SAME ID'), [first])
  assert.deepEqual(search('Studio B'), [])
  assert.deepEqual(
    modelPickerRows(saved, b, current, undefined, false, '').map(({ ref }) => ref),
    [second],
  )
})

test('global browsing can use offline models and keeps a draft star after refreshing the list', () => {
  assert.ok(modelPickerRows({}, a, [], undefined, true, '').length)
  assert.deepEqual(modelPickerRows({}, a, [], undefined, false, ''), [])
  const live = [{ id: 'other' }]
  const rows = modelPickerRows({}, a, [], live, true, '', [first])
  assert.deepEqual(
    rows.map(({ ref }) => ref),
    [{ ...first, model: 'other' }, first],
  )
  assert.equal(canRefreshModels(a), true)
  assert.equal(canRefreshModels({ ...a, apiKey: '' }), false)
  assert.equal(canRefreshModels({ ...a, provider: 'vertex' }), false)
})
