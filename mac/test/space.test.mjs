import assert from 'node:assert/strict'
import { chmodSync, linkSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test as one } from 'node:test'
import { Worker } from 'node:worker_threads'
import { analyzeSpace } from '../engine/space.ts'
import { measureAll, Pool, sizeOf } from '../engine/walk.ts'

const threads = (rules) => new Pool(4, () => new Worker(new URL('./walker.ts', import.meta.url), { workerData: rules }))
/** The pool the test that is running reads with; none on one thread. */
let pool
/** Everything holds on one thread and on several. */
function test(name, body) {
  for (const [how, p] of [['one thread', undefined], ['several threads', threads]])
    one(`${name} (${how})`, async () => {
      pool = p
      await body()
    })
}

const MB = 1024 * 1024
function home(files) {
  const root = mkdtempSync(join(tmpdir(), 'isweep-space-'))
  for (const [path, mb] of Object.entries(files)) {
    const full = join(root, path)
    mkdirSync(dirname(full), { recursive: true })
    writeFileSync(full, Buffer.alloc(mb * MB, 1))
  }
  return root
}
const run = (root, extra = {}) => analyzeSpace({ home: root, appDirs: [join(root, 'Applications')], pool, ...extra })
const cat = (result, id) => result.categories.find((c) => c.id === id)
const part = (result, id, name) => cat(result, id).parts.find((p) => p.name === name)

test('each file is counted in exactly one place', async () => {
  const root = home({
    'Library/Developer/CoreSimulator/a': 3,
    'Library/Developer/Xcode/DerivedData/b': 2,
    'Library/Developer/Xcode/other': 1,
    'Library/Caches/pip/c': 2,
    'Library/Caches/com.example.app/d': 1,
    'Downloads/e': 4,
    'Applications/Example.app/Contents/f': 5,
  })
  const r = await run(root)
  assert.equal(part(r, 'dev', '模拟器数据').bytes, 3 * MB)
  assert.equal(part(r, 'dev', 'Xcode 构建产物').bytes, 2 * MB)
  assert.equal(part(r, 'dev', '其他开发文件').bytes, 1 * MB)
  assert.equal(part(r, 'dev', '依赖缓存').bytes, 2 * MB)
  assert.equal(cat(r, 'cache').bytes, 1 * MB)
  assert.equal(cat(r, 'personal').bytes, 4 * MB)
  assert.equal(part(r, 'apps', 'Example').bytes, 5 * MB)
  rmSync(root, { recursive: true, force: true })
})

test('chat caches and app containers are never counted', async () => {
  const root = home({
    'Library/Caches/com.tencent.xinWeChat/a': 3,
    'Library/Caches/ru.keepcoder.Telegram/b': 3,
    'Library/Caches/com.example/c': 1,
    'Library/Containers/com.example/d': 6,
    'Library/Group Containers/x/e': 6,
  })
  const r = await run(root)
  assert.equal(r.categories.reduce((n, c) => n + c.bytes, 0), 1 * MB)
  rmSync(root, { recursive: true, force: true })
})

test('symlinks are not followed and hard links count once', async () => {
  const root = home({ 'Downloads/a': 2, 'outside/big': 8 })
  linkSync(join(root, 'Downloads/a'), join(root, 'Downloads/a-again'))
  symlinkSync(join(root, 'outside'), join(root, 'Downloads/link'))
  const bytes = cat(await run(root), 'personal').bytes
  assert.ok(bytes >= 2 * MB && bytes < 2.1 * MB, String(bytes))
  rmSync(root, { recursive: true, force: true })
})

test('empty folders are not opened, and what lies next to or below them still counts', async () => {
  const root = mkdtempSync(join(tmpdir(), 'isweep-empty-'))
  try {
    const full = join(root, 'full')
    mkdirSync(join(full, 'empty'), { recursive: true })
    // Only a folder inside, only a hidden file inside: neither is empty.
    mkdirSync(join(full, 'a', 'b', 'c'), { recursive: true })
    writeFileSync(join(full, 'a', 'b', 'c', 'deep.bin'), Buffer.alloc(40_000, 1))
    mkdirSync(join(full, 'hidden'))
    writeFileSync(join(full, 'hidden', '.one'), Buffer.alloc(20_000, 1))
    const size = (p) => lstatSync(p).blocks * 512
    const want = size(join(full, 'a', 'b', 'c', 'deep.bin')) + size(join(full, 'hidden', '.one'))
    assert.equal(sizeOf(full).bytes, want)
    // One that cannot be read and is not empty is still reported.
    chmodSync(join(full, 'hidden'), 0)
    const got = sizeOf(full)
    chmodSync(join(full, 'hidden'), 0o700)
    assert.equal(got.state, 'partial')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

test('a refused folder is reported, never shown as empty', async () => {
  const root = home({ '.Trash/a': 1, 'Downloads/ok': 1, 'Downloads/locked/b': 1 })
  chmodSync(join(root, '.Trash'), 0)
  chmodSync(join(root, 'Downloads/locked'), 0)
  const r = await run(root)
  assert.equal(cat(r, 'trash').state, 'denied')
  assert.equal(cat(r, 'personal').state, 'partial')
  assert.equal(cat(r, 'dev').state, 'absent')
  chmodSync(join(root, '.Trash'), 0o755)
  chmodSync(join(root, 'Downloads/locked'), 0o755)
  rmSync(root, { recursive: true, force: true })
})

test('progress is reported per category and a time limit marks the result', async () => {
  const files = {}
  for (let i = 0; i < 2100; i++) files[`Downloads/f${i}`] = 0
  const root = home(files)
  const done = []
  const r = await run(root, { categoryTimeoutMs: -1, onDone: (id) => done.push(id) })
  assert.deepEqual(done, ['dev', 'personal', 'apps', 'cache', 'trash'])
  assert.equal(cat(r, 'personal').state, 'timeout')
  rmSync(root, { recursive: true, force: true })
})

test('a running analysis says how far it has got', async () => {
  const files = { 'Library/Developer/Xcode/DerivedData/a/big': 3 }
  for (let i = 0; i < 2100; i++) files[`Library/Developer/Xcode/DerivedData/a/f${i}`] = 0
  const root = home(files)
  const seen = []
  const r = await run(root, { onProgress: (p) => seen.push(p) })
  const dev = seen.filter((p) => p.id === 'dev')
  // First a start, at nothing; last the finished size, the same as in the result.
  assert.deepEqual({ ...dev[0] }, { id: 'dev', bytes: 0 })
  assert.equal(dev.at(-1).done, true)
  assert.equal(dev.at(-1).state, 'ok')
  assert.equal(dev.at(-1).bytes, cat(r, 'dev').bytes)
  // In between, the part being read is named and the size never runs backwards.
  const during = dev.slice(1, -1)
  assert.ok(during.length >= 1 && during.every((p) => p.part && !p.done))
  assert.ok(dev.every((p, i) => i === 0 || p.bytes >= dev[i - 1].bytes))
  assert.deepEqual(seen.filter((p) => p.done).map((p) => p.id), ['dev', 'personal', 'apps', 'cache', 'trash'])
  rmSync(root, { recursive: true, force: true })
})


one('many small folders still show progress', async () => {
  // No single app is big enough to report from inside its own walk.
  const files = {}
  for (let i = 0; i < 12; i++) files[`Applications/App${i}.app/Contents/x`] = 1
  const root = home(files)
  const seen = []
  const clock = Date.now
  // Each look at the clock is a quarter of a second later than the last, so nothing is held back as too soon.
  let t = clock()
  Date.now = () => (t += 250)
  try {
    await run(root, { onProgress: (p) => seen.push(p), only: ['apps'], pool: undefined })
  } finally {
    Date.now = clock
  }
  const during = seen.filter((p) => p.id === 'apps' && !p.done).slice(1)
  assert.equal(new Set(during.map((p) => p.part)).size, 12)
  assert.ok(during.every((p) => /^App\d+$/.test(p.part)))
  assert.ok(during.every((p, i) => i === 0 || p.bytes >= during[i - 1].bytes))
  assert.ok(during.at(-1).bytes >= 12 * MB)
  rmSync(root, { recursive: true, force: true })
})

test('a category that ran out of time says so when it finishes', async () => {
  const files = {}
  for (let i = 0; i < 2100; i++) files[`Downloads/f${i}`] = 0
  const root = home(files)
  const seen = []
  const r = await run(root, { onProgress: (p) => seen.push(p), only: ['personal'], categoryTimeoutMs: -1 })
  assert.equal(cat(r, 'personal').state, 'timeout')
  assert.equal(seen.at(-1).done, true)
  assert.equal(seen.at(-1).state, 'timeout')
  rmSync(root, { recursive: true, force: true })
})

test('a file linked into two parts counts in the first, whichever is read first', async () => {
  const root = home({ 'Library/Developer/CoreSimulator/a': 2, 'Library/Developer/Xcode/other': 1 })
  linkSync(join(root, 'Library/Developer/CoreSimulator/a'), join(root, 'Library/Developer/again'))
  const r = await run(root)
  assert.equal(part(r, 'dev', '模拟器数据').bytes, 2 * MB)
  assert.equal(part(r, 'dev', '其他开发文件').bytes, 1 * MB)
  rmSync(root, { recursive: true, force: true })
})

one('several threads come to the same as one, folder by folder', async () => {
  const files = {}
  for (let i = 0; i < 400; i++) files[`a${i % 7}/b${i % 31}/c${i}/f`] = i % 50 ? 0 : 1
  const root = home(files)
  linkSync(join(root, 'a0/b0/c0/f'), join(root, 'a1/linked'))
  const roots = [0, 1, 2, 3, 4, 5, 6].map((i) => join(root, `a${i}`)).concat(join(root, 'none'), join(root, 'a0/b0/c0/f'))
  const p = threads({})
  const [several, alone] = [await measureAll(roots, { pool: p, deadline: Date.now() + 30_000 }), roots.map(sizeOf)]
  // The same threads can be used again.
  assert.deepEqual(await measureAll(roots, { pool: p, deadline: Date.now() + 30_000 }), several)
  assert.deepEqual(await measureAll([], { pool: p, deadline: Date.now() + 30_000 }), [])
  p.close()
  assert.deepEqual(several, alone)
  rmSync(root, { recursive: true, force: true })
})

one('when a thread dies the others read what it had, and it comes to the same', async () => {
  const files = {}
  for (let i = 0; i < 40; i++) files[`a/${i % 5}/${i}/f`] = 1
  const root = home(files)
  const deadline = Date.now() + 30_000
  const alone = await measureAll([join(root, 'a')], { deadline })
  let made = 0
  // The first dies as soon as it is given something to read, the second before that.
  const dying = ["require('node:worker_threads').parentPort.on('message', () => { throw new Error('lost') })", 'process.exit(3)']
  const p = new Pool(4, () => (made < 2 ? new Worker(dying[made++], { eval: true }) : new Worker(new URL('./walker.ts', import.meta.url), { workerData: {} })))
  assert.deepEqual(await measureAll([join(root, 'a')], { pool: p, deadline }), alone)
  assert.deepEqual(await measureAll([join(root, 'a')], { pool: p, deadline }), alone)
  p.close()
  rmSync(root, { recursive: true, force: true })
})

one('with no thread left the reading ends with an error, not in silence', async () => {
  const root = home({ 'a/b': 1 })
  const p = new Pool(2, () => new Worker('process.exit(3)', { eval: true }))
  await assert.rejects(measureAll([join(root, 'a')], { pool: p, deadline: Date.now() + 30_000 }), /读取中断/)
  p.close()
  rmSync(root, { recursive: true, force: true })
})

test('dependency caches and simulators are also given one by one, and still counted once', async () => {
  const id = '0658AF12-16CB-40A8-B081-F246797E18F6'
  const at = `Library/Developer/CoreSimulator/Devices/${id}`
  const root = home({ [`${at}/data/a`]: 3, 'Library/Developer/CoreSimulator/Caches/b': 1, 'Library/Caches/go-build/c': 4, '.npm/_cacache/d': 2, 'Library/Caches/com.example/e': 1 })
  writeFileSync(join(root, at, 'device.plist'), '<plist><dict><key>name</key>\n<string>A &amp; B</string><key>runtime</key><string>com.apple.CoreSimulator.SimRuntime.iOS-27-2</string></dict></plist>')
  const r = await run(root)
  const sims = part(r, 'dev', '模拟器数据')
  assert.deepEqual(sims.inside.map((i) => [i.name, i.key, Math.round(i.bytes / MB)]), [['A & B（iOS 27.2）', at, 3], ['模拟器共用的文件', 'Library/Developer/CoreSimulator', 1]])
  assert.equal(sims.bytes, sims.inside.reduce((n, i) => n + i.bytes, 0))
  assert.deepEqual(part(r, 'dev', '依赖缓存').inside.map((i) => [i.name, i.bytes / MB]), [['Go 编译缓存', 4], ['npm', 2]])
  assert.equal(part(r, 'dev', '其他开发文件').inside, undefined)
  assert.equal(cat(r, 'cache').bytes, 1 * MB)
  rmSync(root, { recursive: true, force: true })
})
