import assert from 'node:assert/strict'
import { test } from 'node:test'
import { onAccess } from '../ui/access.ts'

test('new access measures the clean list again only when nothing is in the way', () => {
  assert.equal(onAccess('ready', false), 'reload')
  assert.equal(onAccess('loading', false), 'reload')
  // A question on screen keeps its numbers; the list is measured once it is answered.
  assert.equal(onAccess('ready', true), 'later')
  // A clean under way, its result and an error stay as they are.
  assert.equal(onAccess('working', false), 'leave')
  assert.equal(onAccess('done', false), 'leave')
  assert.equal(onAccess('failed', false), 'leave')
  // Never opened: nothing to measure again.
  assert.equal(onAccess(undefined, false), 'leave')
})
