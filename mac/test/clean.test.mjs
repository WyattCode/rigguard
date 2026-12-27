import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { cleanRule, measureRule, safeFolder } from '../engine/clean.ts'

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

test('only the listed caches are removed, and the folders themselves stay', () => {
  const root = home({
    '.npm/_cacache/a': 2,
    '.npm/keep': 1,
    'Library/Caches/pip/x/b': 1,
    'Library/Caches/com.tencent.xinWeChat/c': 1,
    'Documents/d': 1,
  })
  const out = cleanRule('devcache', { home: root, run: no })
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
  cleanRule('devcache', { home: root, run: no })
  assert.ok(has(root, 'Documents/precious'))
  // A cache folder that is itself a link is left alone entirely.
  mkdirSync(join(root, 'Library/Caches'), { recursive: true })
  symlinkSync(join(root, 'Documents'), join(root, 'Library/Caches/Homebrew'))
  assert.equal(safeFolder(root, join(root, 'Library/Caches/Homebrew')), false)
  cleanRule('devcache', { home: root, run: no })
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
  assert.equal(cleanRule('logs', { home: root, run: no }).freed, 2 * MB)
  assert.ok(has(root, 'Library/Logs/app/new.log'))
  rmSync(root, { recursive: true, force: true })
})

test('simulators: only unavailable ones, through simctl', () => {
  const root = home({ 'Library/Developer/CoreSimulator/Devices/AAAA/data': 2, 'Library/Developer/CoreSimulator/Devices/BBBB/data': 3 })
  let deleted = false
  const run = (_cmd, args) => {
    if (args[1] === 'delete') {
      assert.equal(args[2], 'unavailable')
      rmSync(join(root, 'Library/Developer/CoreSimulator/Devices/AAAA'), { recursive: true })
      deleted = true
      return ''
    }
    const gone = deleted ? [] : [{ udid: 'AAAA', isAvailable: false }]
    return JSON.stringify({ devices: { ios: [...gone, { udid: 'BBBB', isAvailable: true }] } })
  }
  assert.equal(measureRule('simulators', { home: root, run }).bytes, 2 * MB)
  assert.equal(cleanRule('simulators', { home: root, run }).freed, 2 * MB)
  assert.ok(has(root, 'Library/Developer/CoreSimulator/Devices/BBBB/data'))
  // No simulator folder: xcrun is not even called.
  const bare = home({})
  assert.equal(measureRule('simulators', { home: bare, run: no }).state, 'absent')
  rmSync(root, { recursive: true, force: true })
  rmSync(bare, { recursive: true, force: true })
})
