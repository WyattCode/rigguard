import assert from 'node:assert/strict'
import { test } from 'node:test'
import { authorize, onAccess } from '../ui/access.ts'

test('new access measures the clean list again only when nothing is in the way', () => {
  assert.equal(onAccess('ready', false), 'reload')
  assert.equal(onAccess('loading', false), 'reload')
  // A question on screen keeps its numbers; the list is measured once it is answered.
  assert.equal(onAccess('ready', true), 'later')
  // A clean under way stays as it is, and so does a list that could not be measured: 重新查看 is the way out of that.
  assert.equal(onAccess('working', false), 'leave')
  assert.equal(onAccess('unlisted', false), 'leave')
  // Never opened: nothing to measure again.
  assert.equal(onAccess(undefined, false), 'leave')
})

test('the entry of an earlier build is removed before the card opens, and only when there may be one', async () => {
  const run = async (past, reset = async () => true) => {
    const calls = []
    globalThis.window = {
      isweep: {
        accessPast: async () => past,
        resetAccess: () => (calls.push('reset'), reset()),
        openAccessGuide: async () => void calls.push('guide'),
      },
    }
    await authorize()
    delete globalThis.window
    return calls
  }
  assert.deepEqual(await run('never'), ['guide'])
  assert.deepEqual(await run('lost'), ['reset', 'guide'])
  // The card still opens when the entry could not be removed: it says how to do it by hand.
  assert.deepEqual(await run('maybe', async () => Promise.reject(new Error('no'))), ['reset', 'guide'])
})
