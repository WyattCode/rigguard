import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { readRecords } from '../engine/records.ts'
import { closeAgent, restoreAgent } from '../engine/toggle.ts'

/** A stand-in for launchd that keeps the two facts the engine reads. */
function launchd({ loaded = true, ignore = [] } = {}) {
  const state = { loaded, disabled: false, calls: [], broken: false }
  const run = (_cmd, args) => {
    if (state.broken) throw new Error('unreadable')
    const [verb] = args
    if (verb === 'list') return `PID\tStatus\tLabel\n${state.loaded ? '7\t0\torg.demo\n' : ''}`
    if (verb === 'print-disabled') return state.disabled ? '"org.demo" => disabled' : ''
    state.calls.push(verb)
    if (ignore.includes(verb)) return ''
    if (verb === 'disable') state.disabled = true
    if (verb === 'enable') state.disabled = false
    if (verb === 'bootout') state.loaded = false
    if (verb === 'bootstrap') state.loaded = true
    return ''
  }
  return { state, run }
}
const setup = (fake) => {
  const dir = mkdtempSync(join(tmpdir(), 'isweep-toggle-'))
  const file = join(dir, 'org.demo.plist')
  writeFileSync(file, 'x')
  return { dir, item: { label: 'org.demo', name: 'Demo', file }, options: { uid: 501, run: fake.run, records: join(dir, 'records.json') } }
}

test('close then restore returns to the state before', () => {
  const fake = launchd()
  const { dir, item, options } = setup(fake)
  assert.equal(closeAgent(item, options).ok, true)
  assert.deepEqual([fake.state.disabled, fake.state.loaded], [true, false])
  const [entry] = readRecords(options.records)
  assert.equal(entry.status, 'closed')
  // Closing again must not overwrite the first way back.
  assert.equal(closeAgent(item, options).ok, false)
  assert.equal(readRecords(options.records).length, 1)
  assert.equal(restoreAgent(entry.id, options).ok, true)
  assert.deepEqual([fake.state.disabled, fake.state.loaded], [false, true])
  assert.equal(readRecords(options.records)[0].status, 'restored')
  rmSync(dir, { recursive: true, force: true })
})

test('an agent that was not loaded is not started by restoring', () => {
  const fake = launchd({ loaded: false })
  const { dir, item, options } = setup(fake)
  closeAgent(item, options)
  restoreAgent(readRecords(options.records)[0].id, options)
  assert.deepEqual(fake.state.calls, ['disable', 'enable'])
  rmSync(dir, { recursive: true, force: true })
})

test('unreadable state means no change', () => {
  const fake = launchd()
  fake.state.broken = true
  const { dir, item, options } = setup(fake)
  assert.equal(closeAgent(item, options).ok, false)
  assert.deepEqual(fake.state.calls, [])
  assert.deepEqual(readRecords(options.records), [])
  rmSync(dir, { recursive: true, force: true })
})

test('results come from reading back, and a failed restore stays restorable', () => {
  const stubborn = launchd({ ignore: ['disable', 'bootout'] })
  const a = setup(stubborn)
  assert.equal(closeAgent(a.item, a.options).message, '没有生效')
  assert.equal(readRecords(a.options.records)[0].status, 'failed')

  const stuck = launchd({ ignore: ['enable'] })
  const b = setup(stuck)
  closeAgent(b.item, b.options)
  const id = readRecords(b.options.records)[0].id
  assert.equal(restoreAgent(id, b.options).ok, false)
  assert.equal(readRecords(b.options.records)[0].status, 'closed')
  rmSync(a.dir, { recursive: true, force: true })
  rmSync(b.dir, { recursive: true, force: true })
})

test('a damaged record file stops changes and is left as it is', () => {
  const fake = launchd()
  const { dir, item, options } = setup(fake)
  writeFileSync(options.records, '{broken')
  assert.equal(closeAgent(item, options).ok, false)
  assert.deepEqual(fake.state.calls, [])
  assert.equal(readFileSync(options.records, 'utf8'), '{broken')
  rmSync(dir, { recursive: true, force: true })
})

test('restoring lifts the disabled mark even when the file is gone, and can finish once it is back', () => {
  const fake = launchd()
  const { dir, item, options } = setup(fake)
  closeAgent(item, options)
  const id = readRecords(options.records)[0].id
  renameSync(item.file, `${item.file}.away`)
  const first = restoreAgent(id, options)
  assert.equal(first.ok, false)
  assert.match(first.message, /已解除禁用/)
  assert.deepEqual([fake.state.disabled, fake.state.loaded], [false, false])
  assert.equal(readRecords(options.records)[0].status, 'closed')
  renameSync(`${item.file}.away`, item.file)
  assert.equal(restoreAgent(id, options).ok, true)
  assert.deepEqual([fake.state.disabled, fake.state.loaded], [false, true])
  rmSync(dir, { recursive: true, force: true })
})

test('a record that cannot be written after the change does not hide the change', () => {
  const fake = launchd()
  const { dir, item, options } = setup(fake)
  // The disk fills up right after the way back was written.
  const run = (cmd, args) => {
    if (args[0] === 'disable') mkdirSync(`${options.records}.tmp`)
    return fake.run(cmd, args)
  }
  const change = closeAgent(item, { ...options, run })
  assert.equal(change.ok, true)
  assert.match(change.message, /记录没能更新/)
  assert.equal(readRecords(options.records)[0].status, 'pending')
  // With no room for the first write, nothing is touched.
  fake.state.disabled = false
  fake.state.loaded = true
  fake.state.calls.length = 0
  assert.equal(closeAgent(item, options).message, '记录无法保存，没有改动')
  assert.deepEqual(fake.state.calls, [])
  rmSync(dir, { recursive: true, force: true })
})
