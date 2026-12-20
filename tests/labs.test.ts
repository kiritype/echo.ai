import assert from 'node:assert/strict'
import test from 'node:test'
import { labDefinitions, labEnabled, labIds, labValues, mergeLabs, roomOverrides } from '../labs/registry.ts'
import { prefsSchema, settingsSchema } from '../server/storage/schema.ts'

test('registered lab IDs are unique, stable keys shared by settings and request validation', () => {
  assert.equal(new Set(labIds).size, labDefinitions.length)
  assert.deepEqual(Object.keys(labValues()), labIds)
  for (const definition of labDefinitions) {
    const { id, name, category, description, defaultEnabled } = definition
    assert.match(id, /^[a-z][a-zA-Z0-9]*$/)
    assert.ok(name.trim() && category.trim() && description.trim())
    assert.equal(labEnabled({}, id), defaultEnabled)
    const change = { labs: { [id]: !defaultEnabled } }
    assert.deepEqual(settingsSchema.shape.labs.parse(change.labs), change.labs)
    assert.equal(mergeLabs({}, change)[id], !defaultEnabled)
    assert.equal(mergeLabs({ labs: { [id]: false } }, change)[id], false)
  }
})

test('only room-scoped labs accept overrides, and null resumes following the global value', () => {
  const schema = prefsSchema.shape.labs
  assert.ok(!schema.safeParse({ missingLab: true }).success)
  for (const { id, scope } of labDefinitions) {
    const roomScoped = scope === 'room'
    const global = { labs: { [id]: true } }
    const off = { [id]: false }
    const inherit = { [id]: null }
    assert.equal(schema.safeParse(off).success, roomScoped)
    assert.equal(schema.safeParse(inherit).success, roomScoped)
    assert.equal(labEnabled(global, id, { labs: off }), !roomScoped)
    assert.equal(labValues(global, { labs: off })[id], !roomScoped)
    assert.equal(labEnabled(global, id, { labs: inherit }), true)
    assert.deepEqual(roomOverrides({}, off), roomScoped ? off : undefined)
    assert.deepEqual(roomOverrides(off), roomScoped ? off : undefined)
    assert.equal(roomOverrides(inherit, off), undefined)
  }
})
