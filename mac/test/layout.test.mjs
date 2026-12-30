import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kept, leader, ring, settle, share, tickable } from '../ui/layout.ts'

const GB = 1e9
const part = (name, gb, state = 'ok') => ({ name, bytes: gb * GB, state })
const item = (id, gb, more = {}) => ({ id, bytes: gb * GB, count: 1, state: 'ok', ...more })
const dev = { id: 'dev', bytes: 173 * GB, state: 'ok', parts: [part('模拟器数据', 126), part('Xcode 构建产物', 20), part('依赖缓存', 7), part('其他开发文件', 20)] }

test('the ring names the biggest category, never the Trash', () => {
  const cat = (id, gb) => ({ id, bytes: gb * GB, state: 'ok', parts: [] })
  assert.equal(leader([cat('dev', 3), cat('personal', 40), cat('trash', 90)]), 'personal')
  assert.equal(leader([cat('dev', 0), cat('apps', 0)]), 'dev')
  assert.equal(leader([]), 'dev')
})

test('a category says what share of the used space it holds', () => {
  assert.equal(share(173 * GB, 540 * GB), '占已用的 32%')
  assert.equal(share(1 * GB, 540 * GB), '占已用的不到 1%')
  assert.equal(share(0, 540 * GB), '')
  assert.equal(share(5 * GB, 0), '')
})

test('a row to tick is for something found, readable and worth deleting', () => {
  assert.equal(tickable(item('logs', 0.5)), true)
  assert.equal(tickable(item('logs', 0.0004)), false)
  assert.equal(tickable(item('logs', 0.5, { count: 0 })), false)
  assert.equal(tickable(item('browser', 0.5, { state: 'denied' })), false)
  // Start-up files weigh nothing; what matters is that they are there.
  assert.equal(tickable(item('leftovers', 0.000004)), true)
})

const result = (categories) => ({ total: 995 * GB, free: 441 * GB, other: 300 * GB, overlap: false, categories })
const freed = (id, gb, more = {}) => ({ id, freed: gb * GB, failed: 0, ...more })

test('what was deleted is taken out of its category, and only out of that one', () => {
  const apps = { id: 'apps', bytes: 22 * GB, state: 'ok', parts: [part('A', 22)] }
  const after = settle(result([dev, apps]), [freed('devcache', 8.4)])
  assert.equal(after.categories[0].bytes / GB, 164.6)
  assert.equal(after.categories[1], apps)
  assert.equal(after.other, 300 * GB)
  // Out of the caches first, then out of the build products; never out of the simulators.
  assert.deepEqual(after.categories[0].parts.map((p) => p.bytes / GB), [126, 18.6, 0, 20])
  // The parts alone add up to the category again.
  assert.equal(Math.round(after.categories[0].parts.reduce((n, p) => n + p.bytes, 0) / 1e8) / 10, 164.6)
})

test('a clean that left some behind takes out only what it deleted', () => {
  const cache = { id: 'cache', bytes: 8 * GB, state: 'ok', parts: [part('应用缓存', 7), part('日志', 1)] }
  const after = settle(result([cache]), [freed('browser', 1.5, { failed: 3 }), freed('logs', 5)]).categories[0]
  // The log figure was read a moment earlier than the clean measured it: never below nothing.
  assert.deepEqual(after.parts.map((p) => p.bytes / GB), [5.5, 0])
  assert.equal(after.bytes / GB, 1.5)
})

test('moving start-up files to the Trash and a clean that deleted nothing leave the result alone', () => {
  const apps = { id: 'apps', bytes: 22 * GB, state: 'ok', parts: [part('A', 22)] }
  const before = result([dev, apps])
  const after = settle(before, [freed('leftovers', 0, { moved: 3 }), freed('devcache', 0, { failed: 2 })])
  assert.deepEqual(after.categories, before.categories)
  assert.equal(settle(before, []).categories[0], dev)
})

const round = (bytes) => Math.round(bytes / 1e8) / 10

test('what can be cleaned is a part of the ring of its own, and is not counted in its category as well', () => {
  const cache = { id: 'cache', bytes: 8 * GB, state: 'ok', parts: [part('应用缓存', 7), part('日志', 1)] }
  const before = result([dev, cache])
  const cards = [item('devcache', 8.4), item('browser', 2), item('logs', 0.5)]
  const left = kept(before, cards)
  assert.deepEqual(left.categories.map((c) => round(c.bytes)), [164.6, 5.5])
  // Nothing is changed in what was read.
  assert.equal(before.categories[0].bytes, 173 * GB)
  const { arcs, others } = ring(before, 'dev', cards, ['devcache', 'logs'])
  assert.deepEqual(arcs.map((a) => [a.tone, round(a.bytes), !!a.faint]), [
    ['other', 300, false],
    ['lead', 164.6, false],
    ['rest', 5.5, false],
    ['can', 8.9, false],
    ['can', 2, true],
  ])
  assert.equal(others, 1)
  // The whole ring is what is used, no more.
  assert.equal(round(arcs.reduce((n, a) => n + a.bytes, 0)), 481)
})

test('copies that share storage never push the ring past what is used', () => {
  const big = { id: 'personal', bytes: 400 * GB, state: 'ok', parts: [part('文稿', 400)] }
  // 554 GB used, but the categories and the rest come to 873 GB.
  const { arcs } = ring(result([dev, big]), 'personal', [item('devcache', 4)], [])
  const total = arcs.reduce((n, a) => n + a.bytes, 0)
  assert.equal(round(total), 554)
  // What can be cleaned is drawn at its real size; the rest gives way.
  assert.equal(round(arcs[4].bytes), 4)
  assert.ok(arcs[1].bytes > arcs[2].bytes && arcs[2].bytes > 0)
})

test('with nothing to clean the ring is only what was read', () => {
  const { arcs, others } = ring(result([dev, { id: 'apps', bytes: 0, state: 'absent', parts: [] }]), 'dev', [], [])
  assert.deepEqual(arcs.map((a) => round(a.bytes)), [300, 173, 0, 0, 0])
  assert.equal(others, 0)
})
