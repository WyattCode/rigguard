import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { listBackground, parseDisabled, parseList, run } from '../engine/agents.ts'
import { KEEP } from '../engine/catalog.ts'

const plist = (keys) => `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>${keys}</dict></plist>`
const str = (k, v) => `<key>${k}</key><string>${v}</string>`
const write = (path, text) => {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

test('launchctl output is understood on old and new macOS', () => {
  assert.deepEqual([...parseDisabled('"a" => disabled\n"b" => enabled\n"c" => true\n"d" => false')], ['a', 'c'])
  assert.deepEqual([...parseList('PID\tStatus\tLabel\n12\t0\ta\n-\t0\tb\n')], [['a', true], ['b', false]])
})

test('items are grouped by what can be done with them, using real plutil', () => {
  const root = mkdtempSync(join(tmpdir(), 'isweep-agents-'))
  const home = join(root, 'home')
  const library = join(root, 'Library')
  const apps = join(root, 'Applications')
  const bin = join(apps, 'Demo.app/Contents/MacOS/helper')
  write(bin, '')
  const agent = (label, extra = '') => write(join(home, `Library/LaunchAgents/${label}.plist`), plist(str('Label', label) + extra))
  agent('org.demo.helper', str('Program', bin) + '<key>KeepAlive</key><true/>')
  agent('org.gone.helper', str('Program', join(apps, 'Gone.app/Contents/MacOS/x')))
  agent('org.mystery', str('Program', '/bin/sh'))
  agent('com.sogou.inputmethod.helper', str('Program', bin))
  agent('com.apple.ignored')
  agent('org.demo.inhome', str('Program', join(home, 'bin/tool')))
  agent('org.script', '<key>ProgramArguments</key><array><string>/usr/bin/osascript</string><string>-l</string><string>' + join(home, 'bin/run.scpt') + '</string></array>')
  agent('org.inline', '<key>ProgramArguments</key><array><string>/bin/sh</string><string>-c</string><string>echo   hi</string></array>')
  agent('so.vendor.demo.login', str('Program', '/bin/sh'))
  agent('so.vendor.demonstration', str('Program', '/bin/sh'))
  agent('homebrew.mxcl.redis', str('Program', '/bin/sh'))
  agent('homebrew.mxcl.postgresql@16', str('Program', '/bin/sh'))
  agent('org.example.remote', str('Program', bin))
  agent('org.demo.external', str('Program', '/Volumes/Unplugged/Demo.app/Contents/MacOS/demo'))
  // Reached through links into a disk that is not plugged in, directly and through a relative hop.
  symlinkSync('/Volumes/isweep-test-unplugged/Apps', join(root, 'Elsewhere'))
  symlinkSync('Elsewhere', join(root, 'Again'))
  agent('org.demo.linked', str('Program', join(root, 'Again/Demo.app/Contents/MacOS/demo')))
  symlinkSync(join(root, 'nowhere'), join(root, 'Dangling'))
  agent('org.demo.dangling', str('Program', join(root, 'Dangling/demo')))
  write(join(library, 'LaunchDaemons/org.demo.daemon.plist'), plist(str('Label', 'org.demo.daemon') + str('Program', bin)))
  write(
    join(apps, 'Demo.app/Contents/Library/LoginItems/Starter.app/Contents/Info.plist'),
    plist(str('CFBundleIdentifier', 'org.demo.starter')),
  )

  const calls = []
  const fake = (cmd, args) => {
    if (cmd !== '/bin/launchctl') return run(cmd, args)
    calls.push(args[0])
    if (args[0] === 'list') return 'PID\tStatus\tLabel\n99\t0\torg.demo.helper\n'
    if (args[0] === 'print-disabled') return args[1] === 'system' ? '"org.demo.daemon" => disabled' : ''
    throw new Error('not expected')
  }
  const { items, unreadable } = listBackground({ home, library, appDirs: [apps], uid: 501, run: fake })
  const by = Object.fromEntries(items.map((i) => [i.label, i]))

  assert.deepEqual(unreadable, [])
  assert.equal(by['com.apple.ignored'], undefined)
  assert.equal(by['org.demo.helper'].group, 'closable')
  assert.equal(by['org.demo.helper'].state, 'running')
  assert.equal(by['org.demo.helper'].name, 'Demo')
  assert.equal(by['org.gone.helper'].orphan, true)
  assert.equal(by['org.gone.helper'].group, 'look')
  assert.equal(by['org.mystery'].group, 'look')
  assert.equal(by['org.mystery'].note, '没有收录它的说明')
  assert.equal(by['org.mystery'].program, '/bin/sh')
  assert.equal(by['org.demo.inhome'].program, '~/bin/tool')
  // A script launcher: show the script, or the command when there is no file.
  assert.equal(by['org.script'].program, '~/bin/run.scpt')
  assert.equal(by['org.inline'].program, 'sh -c echo hi')
  // An identifier with the app's name as a whole part is listed under that app; a longer word is not.
  assert.equal(by['so.vendor.demo.login'].name, 'Demo')
  assert.equal(by['so.vendor.demo.login'].group, 'look')
  assert.match(by['so.vendor.demo.login'].note, /^看标识像是 Demo 的组件/)
  assert.equal(by['so.vendor.demonstration'].name, 'so.vendor.demonstration')
  // Unrelated services under one prefix keep their own names, so each gets its own row.
  assert.equal(by['homebrew.mxcl.redis'].name, 'Homebrew 服务 · redis')
  assert.equal(by['homebrew.mxcl.postgresql@16'].name, 'Homebrew 服务 · postgresql@16')
  assert.match(by['org.demo.daemon'].note, /^系统级，改动需要管理员权限。/)
  assert.equal(by['com.sogou.inputmethod.helper'].group, 'keep')
  assert.equal(by['org.example.remote'].group, 'keep')
  assert.equal(by['org.demo.external'].orphan, false)
  assert.equal(by['org.demo.linked'].orphan, false)
  assert.equal(by['org.demo.dangling'].orphan, true)
  assert.equal(by['org.demo.daemon'].state, 'disabled')
  assert.equal(by['org.demo.daemon'].group, 'keep')
  assert.equal(by['org.demo.starter'].scope, 'embedded')
  assert.equal(by['org.demo.starter'].state, 'unknown')
  assert.equal(by['org.demo.starter'].what, '内嵌组件 starter')
  // Only reading subcommands are ever used.
  assert.ok(calls.every((c) => ['list', 'print', 'print-disabled'].includes(c)), calls.join())
  rmSync(root, { recursive: true, force: true })
})

test('remote access and security tools are never suggested for closing', () => {
  for (const label of ['com.realvnc.vncserver', 'com.paloaltonetworks.gp.pangps', 'com.crowdstrike.falcon.UserAgent', 'com.jamf.management', 'com.eset.esets_gui'])
    assert.ok(KEEP.test(label), label)
  assert.ok(!KEEP.test('com.example.preset-sync'))
})
