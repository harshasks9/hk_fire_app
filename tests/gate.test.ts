import { test } from 'node:test'
import assert from 'node:assert/strict'
import { COOKIE, gate, tokenFor } from '../middleware.ts'

const KEY = '123456'

test('gate blocks a request without a cookie', async () => {
  const r = await gate(new Request('https://x.test/'), KEY)
  assert.equal(r?.status, 401)
})

test('gate rejects a wrong key and accepts the right one', async () => {
  const bad = await gate(new Request('https://x.test/', { method: 'POST', body: new URLSearchParams({ key: '000000' }) }), KEY)
  assert.equal(bad?.status, 401)
  const ok = await gate(new Request('https://x.test/', { method: 'POST', body: new URLSearchParams({ key: KEY }) }), KEY)
  assert.equal(ok?.status, 303)
  assert.match(ok!.headers.get('set-cookie') ?? '', new RegExp(`${COOKIE}=${await tokenFor(KEY)}`))
})

test('gate passes a request with a valid cookie', async () => {
  const r = await gate(new Request('https://x.test/', { headers: { cookie: `${COOKIE}=${await tokenFor(KEY)}` } }), KEY)
  assert.equal(r, undefined)
})
