import assert from 'node:assert/strict'
import { test } from 'node:test'
import { after, blocks, gist, inside, kept, leader, newcomers, programs, settle, settlePicks, share, slices, tickable, turnFolders } from '../ui/layout.ts'

const GB = 1e9
const part = (name, gb, state = 'ok') => ({ name, bytes: gb * GB, state })
const item = (id, gb, more = {}) => ({ id, bytes: gb * GB, count: 1, state: 'ok', ...more })
const dev = { id: 'dev', bytes: 173 * GB, state: 'ok', parts: [part('模拟器数据', 126), part('Xcode 构建产物', 20), part('依赖缓存', 7), part('其他开发文件', 20)] }

test('the biggest category is never the Trash', () => {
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

const titles = { dev: { title: '开发工具' }, apps: { title: '应用' }, personal: { title: '个人文件' }, cache: { title: '缓存和日志' }, trash: { title: '废纸篓' } }

test('what can be cleaned is a block of its own, and is not counted in its category as well', () => {
  const cache = { id: 'cache', bytes: 8 * GB, state: 'ok', parts: [part('应用缓存', 7), part('日志', 1)] }
  const before = result([dev, cache])
  const left = kept(before, [item('devcache', 8.4), item('browser', 2), item('logs', 0.5)])
  assert.deepEqual(left.categories.map((c) => round(c.bytes)), [164.6, 5.5])
  // Nothing is changed in what was read.
  assert.equal(before.categories[0].bytes, 173 * GB)
})

const D = 'Library/Developer/CoreSimulator/Devices'
const inner = (name, key, gb) => ({ name, key, bytes: gb * GB, state: 'ok' })
const detailed = {
  id: 'dev',
  bytes: 150 * GB,
  state: 'ok',
  parts: [
    { ...part('依赖缓存', 60), inside: [inner('Go 编译缓存', 'Library/Caches/go-build', 40), inner('npm', '.npm', 12), inner('pnpm', '.pnpm-store', 5), inner('pnpm', 'Library/pnpm', 3)] },
    { ...part('模拟器数据', 70), inside: [inner('iPhone 17', `${D}/A`, 40), inner('iPhone 17', `${D}/B`, 30)] },
    { ...part('Xcode 构建产物', 15), inside: [inner('编译中间文件', 'Library/Developer/Xcode/DerivedData', 15)] },
    part('其他开发文件', 5),
  ],
}

test('a clean takes what it deleted out of the very folders it deleted it from', () => {
  const after = settle(result([detailed]), [freed('devcache', 9, { from: [{ key: '.npm/_cacache', bytes: 7 * GB }, { key: 'Library/Developer/Xcode/DerivedData', bytes: 2 * GB }] })]).categories[0]
  assert.deepEqual(after.parts.map((p) => p.bytes / GB), [53, 70, 13, 5])
  assert.deepEqual(after.parts[0].inside.map((i) => i.bytes / GB), [40, 5, 5, 3])
  assert.equal(after.bytes / GB, 141)
  // Nothing is changed in what was read, nor in what was told about the clean.
  assert.equal(detailed.parts[0].inside[1].bytes, 12 * GB)
  // A folder with a name that only starts the same is another folder.
  const other = settle(result([detailed]), [freed('simulators', 30, { from: [{ key: `${D}/B`, bytes: 30 * GB }] })]).categories[0]
  assert.deepEqual(other.parts[1].inside.map((i) => i.bytes / GB), [40, 0])
})

test('developer files are shown kind by kind only when they are most of the disk', () => {
  const apps = { id: 'apps', bytes: 22 * GB, state: 'ok', parts: [part('A', 2), part('B', 20)] }
  const trash = { id: 'trash', bytes: 90 * GB, state: 'ok', parts: [part('废纸篓', 90)] }
  const split = blocks(result([detailed, apps, trash]), 'dev', titles)
  assert.deepEqual(split.map((b) => [b.id, b.bytes / GB]), [['simulators', 70], ['deps', 60], ['apps', 22], ['xcode', 20]])
  // One tool in several folders is one line; two simulators with the same name are two.
  assert.deepEqual(split[1].parts.map((p) => [p.name, p.bytes / GB]), [['Go 编译缓存', 40], ['npm', 12], ['pnpm', 8]])
  assert.deepEqual(split[0].parts.map((p) => p.bytes / GB), [40, 30])
  assert.deepEqual(split[3].parts.map((p) => p.name), ['编译中间文件', '其他开发文件'])
  assert.deepEqual(blocks(result([detailed, apps]), 'apps', titles).map((b) => b.id), ['dev', 'apps'])
  assert.deepEqual(split[2].parts.map((p) => p.name), ['B', 'A'])
})

test('something that could not be read is listed last, and says so', () => {
  const locked = { id: 'personal', bytes: 0, state: 'denied', parts: [part('文稿', 0, 'denied')] }
  const none = { id: 'cache', bytes: 0, state: 'absent', parts: [] }
  const list = blocks(result([dev, locked, none]), 'dev', titles)
  assert.deepEqual(list.map((b) => b.id), ['simulators', 'xcode', 'deps', 'personal'])
  assert.equal(gist(list[3]), '没有权限')
  const slow = { ...dev, parts: [part('模拟器数据', 9, 'timeout'), part('依赖缓存', 5, 'partial')] }
  assert.deepEqual(blocks(result([slow]), 'dev', titles).map((b) => b.state), ['timeout', 'partial'])
})

const caches = item('devcache', 10, { from: [{ key: '.npm/_cacache', bytes: 6 * GB }, { key: 'Library/Caches/pip', bytes: 3 * GB }, { key: 'Library/Caches/New', bytes: 1 * GB }] })

test('what can be cleaned is told apart by program, and nothing that would go is left unsaid', () => {
  assert.deepEqual(slices(caches).map((s) => [s.name, s.bytes / GB]), [['npm', 6], ['pip', 3], ['~/Library/Caches/New', 1]])
  const web = item('browser', 3, { from: [{ key: 'Library/Caches/Firefox/Profiles/a/cache2', bytes: 1 * GB }, { key: 'Library/Caches/Firefox/Profiles/b/cache2', bytes: 2 * GB }] })
  assert.deepEqual(slices(web).map((s) => [s.name, s.keys.length]), [['Firefox', 2]])
  assert.deepEqual(slices(item('logs', 1)), [])
  assert.equal(after(caches, ['.npm/_cacache']) / GB, 4)
  assert.equal(after(caches, ['elsewhere']) / GB, 10)
})

test('folders are left out and taken back one at a time', () => {
  const [npm, pip, other] = caches.from.map((s) => s.key)
  let p = turnFolders(caches, [npm], { picked: ['devcache', 'logs'], skip: ['x'] })
  assert.deepEqual(p, { picked: ['devcache', 'logs'], skip: ['x', npm] })
  p = turnFolders(caches, [other], turnFolders(caches, [pip], p))
  // Nothing of it left: it is not ticked any more, and not half ticked the next time.
  assert.deepEqual(p, { picked: ['logs'], skip: ['x'] })
  // The first one ticked again is the only one that goes.
  p = turnFolders(caches, [pip], p)
  assert.deepEqual(p, { picked: ['logs', 'devcache'], skip: ['x', npm, other] })
  assert.deepEqual(turnFolders(caches, [npm], p).skip, ['x', other])
})

test('what was left out stays out when the list is measured again', () => {
  const [npm, pip, other] = caches.from.map((s) => s.key)
  assert.deepEqual(settlePicks([caches, item('logs', 1)], ['devcache'], ['npm', 'gone']), { picked: ['devcache'], skip: [npm] })
  // Only what was left out is still there.
  assert.deepEqual(settlePicks([caches], ['devcache'], programs([npm, pip, other])), { picked: [], skip: [] })
})

test('a program that was left out stays out with folders it got since', () => {
  const profile = (name) => ({ key: `Library/Caches/Firefox/Profiles/${name}/cache2`, bytes: GB })
  const chrome = { key: 'Library/Caches/Google/Chrome', bytes: 2 * GB }
  const web = (...from) => item('browser', from.length, { from })
  assert.deepEqual(settlePicks([web(chrome, profile('a'), profile('b'))], ['browser'], ['Firefox']), { picked: ['browser'], skip: [profile('a').key, profile('b').key] })
  // The folder it was left out with is gone, another one is there.
  assert.deepEqual(settlePicks([web(chrome, profile('b'))], ['browser'], programs([profile('a').key])).skip, [profile('b').key])
})

test('with some of it chosen by hand, a program nobody has seen yet stays out too', () => {
  const [npm, pip] = caches.from
  const shown = [item('devcache', 9, { from: [npm, pip] })]
  const now = [item('devcache', 10, { from: [npm, pip, { key: 'Library/Caches/Yarn', bytes: GB }] })]
  assert.deepEqual(newcomers(now, shown, ['pip']), ['Yarn'])
  // Ticked as a whole it goes as a whole; what was left out of something else does not matter.
  assert.deepEqual(newcomers(now, shown, []), [])
  assert.deepEqual(newcomers(now, shown, ['Firefox']), [])
  assert.deepEqual(newcomers(now, [], ['pip']), [])
})

test('simulators are counted the same way in the list and inside', () => {
  const block = (id, ...parts) => ({ id, title: '', bytes: 1, state: 'ok', parts })
  const devices = block('simulators', part('iPhone 17', 4), part('iPhone 17', 3), part('模拟器共用的文件', 2))
  assert.equal(gist(devices), '2 个模拟器')
  assert.equal(inside(devices), ' 2 个模拟器和它们共用的文件')
  assert.equal(inside(block('apps', part('A', 4), part('B', 0))), ' 1 个应用')
  assert.equal(inside(block('deps', part('npm', 4), part('pip', 0, 'denied'))), ' 2 项')
})
