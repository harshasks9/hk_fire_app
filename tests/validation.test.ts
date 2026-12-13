import { test } from 'node:test'
import assert from 'node:assert/strict'
import { runValidation } from '../src/engine/validation.ts'

const checks = runValidation()
for (const c of checks) {
  test(`${c.id}. [${c.area}] ${c.name}`, () => {
    assert.ok(c.passed, c.detail)
  })
}
