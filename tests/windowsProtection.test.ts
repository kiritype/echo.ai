import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import test from 'node:test'
import { protectWindows, unprotectWindows } from '../server/security/windowsProtection.ts'

test(
  'Windows protects binary keys for the current account and rejects tampered data',
  {
    skip: process.platform !== 'win32',
  },
  () => {
    const bytes = Buffer.concat([Buffer.from([0, 10, 13, 26, 127, 255]), randomBytes(32)])
    const wrapped = protectWindows(bytes)
    assert.ok(!wrapped.includes(bytes))
    assert.notDeepEqual(wrapped, protectWindows(bytes))
    assert.deepEqual(unprotectWindows(wrapped), bytes)
    wrapped[wrapped.length - 1] ^= 1
    assert.throws(() => unprotectWindows(wrapped), /Windows/)
  },
)

test(
  'unsupported platforms cannot silently store an unprotected key',
  {
    skip: process.platform === 'win32',
  },
  () => {
    const bytes = randomBytes(32)
    assert.throws(() => protectWindows(bytes), /Windows/)
    assert.throws(() => unprotectWindows(bytes), /Windows/)
  },
)
