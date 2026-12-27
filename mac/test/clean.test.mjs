import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { cleanRule, measureRule, planRule, safeFolder } from '../engine/clean.ts'

const MB = 1024 * 1024
function home(files) {
  const root = mkdtempSync(join(tmpdir(), 'isweep-clean-'))
  for (const [path, mb] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, Buffer.alloc(mb * MB, 1))
  }
  return root
}
const no = () => {
  throw new Error('no command expected')
}
const has = (root, path) => existsSync(join(root, path))
/** What the window does: look, then delete what was seen. */
const clean = (id, options) => cleanRule(id, options, planRule(id, options).targets)

test('only the listed caches are removed, and the folders themselves stay', () => {
  const root = home({
    '.npm/_cacache/a': 2,
    '.npm/keep': 1,
    'Library/Caches/pip/x/b': 1,
    'Library/Caches/com.tencent.xinWeChat/c': 1,
    'Documents/d': 1,
  })
  const out = clean('devcache', { home: root, run: no })
  assert.equal(out.freed, 3 * MB)
  assert.equal(out.failed, 0)
  assert.ok(has(root, '.npm/_cacache') && has(root, 'Library/Caches/pip'))
  assert.ok(!has(root, '.npm/_cacache/a') && !has(root, 'Library/Caches/pip/x'))
  for (const kept of ['.npm/keep', 'Library/Caches/com.tencent.xinWeChat/c', 'Documents/d']) assert.ok(has(root, kept), kept)
  rmSync(root, { recursive: true, force: true })
})

test('links are never followed out of a cache folder', () => {
  const root = home({ 'Documents/precious': 1, '.npm/_cacache/a': 1 })
  symlinkSync(join(root, 'Documents'), join(root, '.npm/_cacache/link'))
  clean('devcache', { home: root, run: no })
  assert.ok(has(root, 'Documents/precious'))
  // A cache folder that is itself a link is left alone entirely.
  mkdirSync(join(root, 'Library/Caches'), { recursive: true })
  symlinkSync(join(root, 'Documents'), join(root, 'Library/Caches/Homebrew'))
  assert.equal(safeFolder(root, join(root, 'Library/Caches/Homebrew')), false)
  clean('devcache', { home: root, run: no })
  assert.ok(has(root, 'Documents/precious'))
  assert.equal(safeFolder(root, root), false)
  assert.equal(safeFolder(root, dirname(root)), false)
  rmSync(root, { recursive: true, force: true })
})

test('logs: crash reports and old files only', () => {
  const root = home({ 'Library/Logs/app/old.log': 1, 'Library/Logs/app/new.log': 1, 'Library/Logs/DiagnosticReports/crash.ips': 1 })
  const past = new Date(Date.now() - 30 * 86400_000)
  utimesSync(join(root, 'Library/Logs/app/old.log'), past, past)
  assert.equal(measureRule('logs', { home: root, run: no }).count, 2)
  assert.equal(clean('logs', { home: root, run: no }).freed, 2 * MB)
  assert.ok(has(root, 'Library/Logs/app/new.log'))
  rmSync(root, { recursive: true, force: true })
})

test('simulators: only unavailable ones, through simctl', () => {
  const root = home({ 'Library/Developer/CoreSimulator/Devices/AAAA/data': 2, 'Library/Developer/CoreSimulator/Devices/BBBB/data': 3 })
  let deleted = false
  const run = (_cmd, args) => {
    if (args[1] === 'delete') {
      assert.deepEqual(args.slice(2), ['AAAA'])
      rmSync(join(root, 'Library/Developer/CoreSimulator/Devices/AAAA'), { recursive: true })
      deleted = true
      return ''
    }
    const gone = deleted ? [] : [{ udid: 'AAAA', isAvailable: false }]
    return JSON.stringify({ devices: { ios: [...gone, { udid: 'BBBB', isAvailable: true }] } })
  }
  assert.equal(measureRule('simulators', { home: root, run }).bytes, 2 * MB)
  assert.equal(clean('simulators', { home: root, run }).freed, 2 * MB)
  assert.ok(has(root, 'Library/Developer/CoreSimulator/Devices/BBBB/data'))
  // No simulator folder: xcrun is not even called.
  const bare = home({})
  assert.equal(measureRule('simulators', { home: bare, run: no }).state, 'absent')
  rmSync(root, { recursive: true, force: true })
  rmSync(bare, { recursive: true, force: true })
})

test('only what was shown is deleted: later arrivals and replaced items stay', () => {
  const root = home({ '.Trash/seen': 2, '.Trash/swapped': 1 })
  const plan = planRule('trash', { home: root, run: no })
  assert.deepEqual([plan.item.bytes, plan.item.count], [3 * MB, 2])
  // Dropped into the Trash after the numbers were on screen.
  writeFileSync(join(root, '.Trash/arrived-later'), Buffer.alloc(5 * MB, 1))
  // Same name, different file. The old one is kept aside so the inode cannot be reused.
  renameSync(join(root, '.Trash/swapped'), join(root, 'old'))
  writeFileSync(join(root, '.Trash/swapped'), 'new')
  const out = cleanRule('trash', { home: root, run: no }, plan.targets)
  assert.deepEqual([out.freed, out.failed], [2 * MB, 0])
  assert.ok(!has(root, '.Trash/seen'))
  assert.ok(has(root, '.Trash/arrived-later') && has(root, '.Trash/swapped'))
  // A target outside the rule's folders is ignored even if asked for.
  const outside = join(root, 'old')
  assert.equal(cleanRule('trash', { home: root, run: no }, [{ path: outside, ino: statSync(outside).ino }]).freed, 0)
  assert.ok(has(root, 'old'))
  rmSync(root, { recursive: true, force: true })
})

test('a simulator that could not be deleted is not reported as freed', () => {
  const root = home({ 'Library/Developer/CoreSimulator/Devices/AAAA/data': 5 })
  let broken = false
  const run = (_cmd, args) => {
    if (args[1] === 'delete') broken = true
    if (broken) throw new Error('simctl failed')
    return JSON.stringify({ devices: { ios: [{ udid: 'AAAA', isAvailable: false }] } })
  }
  const plan = planRule('simulators', { home: root, run })
  // simctl now fails both for deleting and for reading back.
  const out = cleanRule('simulators', { home: root, run }, plan.targets)
  assert.deepEqual([out.freed, out.failed], [0, 1])
  assert.ok(has(root, 'Library/Developer/CoreSimulator/Devices/AAAA/data'))
  rmSync(root, { recursive: true, force: true })
})
