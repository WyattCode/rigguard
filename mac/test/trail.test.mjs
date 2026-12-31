import assert from 'node:assert/strict'
import { test } from 'node:test'
import { canStep, closeCategories, closeList, here, START, step, tab, visit } from '../ui/trail.ts'

const space = { page: 'space' }
const list = { page: 'space', drill: 'list' }
const dev = { page: 'space', drill: 'dev' }
const background = { page: 'background' }
const log = { page: 'log' }
const go = (...places) => places.reduce(visit, START)

test('back and forward walk through every page that was opened, categories included', () => {
  let t = go(dev, background, log)
  const seen = [here(t)]
  while (canStep(t, -1)) seen.push(here((t = step(t, -1))))
  assert.deepEqual(seen, [log, background, dev, space])
  while (canStep(t, 1)) t = step(t, 1)
  assert.deepEqual(here(t), log)
  // At either end nothing happens.
  assert.equal(step(t, 1), t)
})

test('going somewhere new forgets what was ahead; going where one is changes nothing', () => {
  const t = visit(step(go(background, log), -1), space)
  assert.deepEqual(t.list, [space, background, space])
  assert.equal(canStep(t, 1), false)
  assert.equal(visit(t, { page: 'space' }), t)
})

test('a new analysis closes the categories down to the list, and leaves no two steps on the same page', () => {
  const t = closeCategories(go(list, dev, background, dev, list, log))
  assert.deepEqual(t, { list: [space, list, background, list, log], at: 4 })
  assert.deepEqual(closeCategories(go(list, dev)), { list: [space, list], at: 1 })
  // Stopped with nothing to show: the first page is what is left.
  assert.deepEqual(closeList(go(list, dev)), { list: [space], at: 0 })
  assert.deepEqual(here(closeList(step(go(dev, background), -1))), space)
})

test('a tab leads back to where one was on it, and pressed again to its first page', () => {
  assert.deepEqual(here(tab(go(list, background), 'space')), list)
  assert.deepEqual(here(tab(go(list, dev, log), 'space')), list)
  assert.deepEqual(here(tab(go(list, space, log), 'space')), space)
  assert.deepEqual(here(tab(go(list, dev), 'space')), space)
  assert.deepEqual(here(tab(go(list), 'background')), background)
  assert.equal(tab(START, 'space'), START)
})

test('the trail does not grow without end', () => {
  let t = START
  for (let i = 0; i < 200; i++) t = visit(t, i % 2 ? log : background)
  assert.ok(t.list.length <= 50 && t.at === t.list.length - 1)
})
