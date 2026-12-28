import assert from 'node:assert/strict'
import { test } from 'node:test'
import { addsWithPlus } from '../shared/version.ts'

test('the access guide knows which macOS adds apps with "+"', () => {
  assert.equal(addsWithPlus('14.6.1'), false)
  assert.equal(addsWithPlus('26.4'), false)
  assert.equal(addsWithPlus('27.2.1'), false)
  assert.equal(addsWithPlus('27.3'), true)
  assert.equal(addsWithPlus('27.10'), true)
  assert.equal(addsWithPlus('28.0'), true)
})
