import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupItems, rowNote, rowStatus } from '../ui/group.ts'

test('one row per program and section', () => {
  const item = (id, name, group) => ({ id, name, group })
  const rows = groupItems([item('a', 'Lemon', 'closable'), item('b', 'Lemon', 'keep'), item('c', 'Lemon', 'keep'), item('d', 'Other', 'keep')])
  assert.deepEqual(rows.map((r) => [r.name, r.group, r.items.map((i) => i.id).join('')]), [
    ['Lemon', 'closable', 'a'],
    ['Lemon', 'keep', 'bc'],
    ['Other', 'keep', 'd'],
  ])
})

test('a row of several parts reports what the parts are doing', () => {
  const part = (id, state, more = {}) => ({ id, state, scope: 'user', canClose: state !== 'disabled', note: 'n', ...more })
  const text = (items, queued = []) => rowStatus(items, queued).text
  assert.equal(text([part('a', 'idle')]), '待命中')
  assert.equal(text([part('a', 'running'), part('b', 'idle')]), '1 个运行中')
  assert.equal(text([part('a', 'idle'), part('b', 'idle')]), '待命中')
  assert.equal(text([part('a', 'notLoaded'), part('b', 'notLoaded')]), '没在运行')
  // After closing a program with two parts the row must not read as merely idle.
  assert.equal(text([part('a', 'disabled'), part('b', 'disabled')]), '已停用')
  assert.equal(text([part('a', 'disabled'), part('b', 'idle')]), '1 个已停用')
  assert.equal(text([part('a', 'running'), part('b', 'disabled')]), '1 个运行中，1 个已停用')
  // A part inside an app has no readable state and is left out of the count.
  assert.equal(text([part('a', 'disabled'), part('b', 'unknown', { scope: 'embedded', canClose: false })]), '已停用')
  assert.equal(text([part('a', 'unknown', { scope: 'embedded', canClose: false }), part('b', 'unknown', { scope: 'embedded', canClose: false })]), '状态未知')
  assert.equal(text([part('a', 'running')], ['a']), '将关闭')
  assert.equal(text([part('a', 'running'), part('b', 'idle')], ['a', 'b']), '将关闭 2 个')
  assert.equal(text([part('a', 'running'), part('b', 'idle')], ['b']), '将关闭其中 1 个')
  assert.equal(rowStatus([part('a', 'running'), part('b', 'idle')], []).running, true)
})

test('a row note does not speak for parts it does not describe', () => {
  const part = (note, scope = 'daemon') => ({ note, scope })
  assert.equal(rowNote([part('same'), part('same')]), 'same')
  assert.equal(rowNote([part('in app', 'embedded'), part('system')]), 'system。各组件情况不同，见详情')
})
