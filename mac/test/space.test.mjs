import assert from 'node:assert/strict'
import { chmodSync, linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { analyzeSpace } from '../engine/space.ts'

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
const run = (root, extra = {}) => analyzeSpace({ home: root, appDirs: [join(root, 'Applications')], ...extra })
const cat = (result, id) => result.categories.find((c) => c.id === id)
const part = (result, id, name) => cat(result, id).parts.find((p) => p.name === name)

test('each file is counted in exactly one place', () => {
  const root = home({
    'Library/Developer/CoreSimulator/a': 3,
    'Library/Developer/Xcode/DerivedData/b': 2,
    'Library/Developer/Xcode/other': 1,
    'Library/Caches/pip/c': 2,
    'Library/Caches/com.example.app/d': 1,
    'Downloads/e': 4,
    'Applications/Example.app/Contents/f': 5,
  })
  const r = run(root)
  assert.equal(part(r, 'dev', '模拟器数据').bytes, 3 * MB)
  assert.equal(part(r, 'dev', 'Xcode 构建产物').bytes, 2 * MB)
  assert.equal(part(r, 'dev', '其他开发文件').bytes, 1 * MB)
  assert.equal(part(r, 'dev', '依赖缓存').bytes, 2 * MB)
  assert.equal(cat(r, 'cache').bytes, 1 * MB)
  assert.equal(cat(r, 'personal').bytes, 4 * MB)
  assert.equal(part(r, 'apps', 'Example').bytes, 5 * MB)
  rmSync(root, { recursive: true, force: true })
})

test('chat caches and app containers are never counted', () => {
  const root = home({
    'Library/Caches/com.tencent.xinWeChat/a': 3,
    'Library/Caches/ru.keepcoder.Telegram/b': 3,
    'Library/Caches/com.example/c': 1,
    'Library/Containers/com.example/d': 6,
    'Library/Group Containers/x/e': 6,
  })
  const r = run(root)
  assert.equal(r.categories.reduce((n, c) => n + c.bytes, 0), 1 * MB)
  rmSync(root, { recursive: true, force: true })
})

test('symlinks are not followed and hard links count once', () => {
  const root = home({ 'Downloads/a': 2, 'outside/big': 8 })
  linkSync(join(root, 'Downloads/a'), join(root, 'Downloads/a-again'))
  symlinkSync(join(root, 'outside'), join(root, 'Downloads/link'))
  const bytes = cat(run(root), 'personal').bytes
  assert.ok(bytes >= 2 * MB && bytes < 2.1 * MB, String(bytes))
  rmSync(root, { recursive: true, force: true })
})

test('a refused folder is reported, never shown as empty', () => {
  const root = home({ '.Trash/a': 1, 'Downloads/ok': 1, 'Downloads/locked/b': 1 })
  chmodSync(join(root, '.Trash'), 0)
  chmodSync(join(root, 'Downloads/locked'), 0)
  const r = run(root)
  assert.equal(cat(r, 'trash').state, 'denied')
  assert.equal(cat(r, 'personal').state, 'partial')
  assert.equal(cat(r, 'dev').state, 'absent')
  chmodSync(join(root, '.Trash'), 0o755)
  chmodSync(join(root, 'Downloads/locked'), 0o755)
  rmSync(root, { recursive: true, force: true })
})

test('progress is reported per category and a time limit marks the result', () => {
  const files = {}
  for (let i = 0; i < 2100; i++) files[`Downloads/f${i}`] = 0
  const root = home(files)
  const done = []
  const r = run(root, { categoryTimeoutMs: -1, onDone: (id) => done.push(id) })
  assert.deepEqual(done, ['dev', 'apps', 'personal', 'cache', 'trash'])
  assert.equal(cat(r, 'personal').state, 'timeout')
  rmSync(root, { recursive: true, force: true })
})
