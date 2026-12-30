import assert from 'node:assert/strict'
import { test } from 'node:test'
import { groupItems, rowLine, rowNote, rowStatus } from '../ui/group.ts'

test('one row per program, listed where it most needs attention', () => {
  const item = (id, name, group) => ({ id, name, group })
  const rows = groupItems([item('a', 'Lemon', 'keep'), item('b', 'Lemon', 'closable'), item('c', 'Lemon', 'keep'), item('d', 'Other', 'keep'), item('e', 'Other', 'look')])
  assert.deepEqual(rows.map((r) => [r.name, r.group, r.items.map((i) => i.id).join('')]), [
    ['Lemon', 'closable', 'abc'],
    ['Other', 'look', 'de'],
  ])
})

test('the line under a name is one short reason', () => {
  const part = (more = {}) => ({ scope: 'user', canClose: false, keep: false, orphan: false, note: 'n', ...more })
  const line = (group, ...items) => rowLine({ group, items })
  assert.equal(line('closable', part({ canClose: true, note: '检查更新' })), '检查更新')
  assert.equal(line('closable', part({ canClose: true }), part({ scope: 'daemon' })), '2 个组件，开关只管其中 1 个')
  assert.equal(line('look', part({ canClose: true })), '认不出来源')
  assert.equal(line('look', part({ orphan: true })), '要运行的程序已经不在了')
  assert.equal(line('keep', part({ keep: true }), part({ keep: true })), '远程控制、输入法或安全类，建议保留 · 2 个组件')
  assert.equal(line('keep', part({ scope: 'embedded' })), '只能在系统设置里开关')
  assert.equal(line('keep', part({ scope: 'daemon' })), '系统级，需要管理员权限')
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
  assert.equal(rowNote([part('in app', 'embedded'), part('system')]), 'system。各组件情况不同，见下面每一项')
})
