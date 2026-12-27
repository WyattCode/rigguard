// Deleting. What may be removed is written here; callers pass only a rule id, never a path.
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs'
import { join, relative } from 'node:path'
import type { CleanId, CleanItem, CleanOutcome, ReadState } from '../shared/types.ts'
import type { Run } from './agents.ts'
import { combine, sizeOf } from './space.ts'

export interface CleanOptions {
  home: string
  run: Run
  now?: number
}

const OLD = 14 * 24 * 3600 * 1000
const missing = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')

/** Folders whose contents may be removed; the folders themselves stay. */
export function folders(home: string, id: CleanId): string[] {
  const h = (p: string) => join(home, p)
  if (id === 'trash') return [h('.Trash')]
  if (id === 'devcache')
    return ['.npm/_cacache', 'Library/Caches/pip', 'Library/Caches/Homebrew', 'Library/Caches/Yarn', '.gradle/caches', '.cargo/registry/cache', 'Library/Developer/Xcode/DerivedData'].map(h)
  if (id === 'browser') {
    // Caches only. Cookies, passwords and history live under Application Support and are never touched.
    const fixed = ['Library/Caches/Google/Chrome', 'Library/Caches/Microsoft Edge', 'Library/Caches/BraveSoftware/Brave-Browser'].map(h)
    const firefox = h('Library/Caches/Firefox/Profiles')
    let profiles: string[] = []
    try {
      profiles = readdirSync(firefox).map((p) => join(firefox, p, 'cache2'))
    } catch {
      // Firefox is not installed.
    }
    return fixed.concat(profiles)
  }
  return []
}

/** True only for a real folder that sits where its path says, inside home: no link anywhere on the way. */
export function safeFolder(home: string, dir: string): boolean {
  const inside = relative(home, dir)
  if (!inside || inside.startsWith('..') || inside.startsWith('/')) return false
  try {
    return lstatSync(dir).isDirectory() && realpathSync(dir) === join(realpathSync(home), inside)
  } catch {
    return false
  }
}

/** Crash reports, and log files nobody has written to for two weeks. */
function oldLogs(home: string, now: number): { files: string[]; state: ReadState } {
  const root = join(home, 'Library/Logs')
  const reports = join(root, 'DiagnosticReports')
  const files: string[] = []
  if (!safeFolder(home, root)) return { files, state: existsSync(root) ? 'denied' : 'absent' }
  let holes = false
  const queue = [root]
  while (queue.length) {
    const dir = queue.pop()!
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch (e) {
      if (!missing(e)) holes = true
      continue
    }
    for (const name of names) {
      const path = join(dir, name)
      try {
        const st = lstatSync(path)
        if (st.isDirectory()) queue.push(path)
        else if (st.isFile() && (dir === reports || now - st.mtimeMs > OLD)) files.push(path)
      } catch (e) {
        if (!missing(e)) holes = true
      }
    }
  }
  return { files, state: holes ? 'partial' : 'ok' }
}

interface Simulators {
  udids: string[]
  bytes: number
  state: ReadState
}

/** Simulator devices whose system version is no longer installed. */
function unavailableSimulators({ home, run }: CleanOptions): Simulators {
  const devices = join(home, 'Library/Developer/CoreSimulator/Devices')
  // Without this folder, calling xcrun could pop up an offer to install developer tools.
  if (!existsSync(devices)) return { udids: [], bytes: 0, state: 'absent' }
  try {
    const list = JSON.parse(run('/usr/bin/xcrun', ['simctl', 'list', 'devices', '--json'])) as {
      devices: Record<string, { udid: string; isAvailable?: boolean }[]>
    }
    const udids = Object.values(list.devices)
      .flat()
      .filter((d) => d.isAvailable === false && /^[0-9A-F-]+$/i.test(d.udid))
      .map((d) => d.udid)
    return { udids, bytes: udids.reduce((n, id) => n + sizeOf(join(devices, id)).bytes, 0), state: 'ok' }
  } catch {
    return { udids: [], bytes: 0, state: 'denied' }
  }
}

function contents(home: string, id: CleanId): { bytes: number; count: number; state: ReadState } {
  let bytes = 0
  let count = 0
  const states: ReadState[] = []
  for (const dir of folders(home, id)) {
    if (!existsSync(dir)) continue
    if (!safeFolder(home, dir)) {
      states.push('denied')
      continue
    }
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch {
      states.push('denied')
      continue
    }
    for (const name of names) {
      const size = sizeOf(join(dir, name))
      bytes += size.bytes
      count++
      states.push(size.state)
    }
    if (!names.length) states.push('ok')
  }
  return { bytes, count, state: combine(states) }
}

export function measureRule(id: CleanId, options: CleanOptions): CleanItem {
  if (id === 'logs') {
    const { files, state } = oldLogs(options.home, options.now ?? Date.now())
    return { id, bytes: files.reduce((n, f) => n + sizeOf(f).bytes, 0), count: files.length, state }
  }
  if (id === 'simulators') {
    const s = unavailableSimulators(options)
    return { id, bytes: s.bytes, count: s.udids.length, state: s.state }
  }
  return { id, ...contents(options.home, id) }
}

export function cleanRule(id: CleanId, options: CleanOptions): CleanOutcome {
  const { home, run } = options
  const before = measureRule(id, options)
  let failed = 0
  const attempt = (fn: () => void) => {
    try {
      fn()
    } catch (e) {
      if (!missing(e)) failed++
    }
  }
  if (id === 'logs') {
    for (const file of oldLogs(home, options.now ?? Date.now()).files) attempt(() => unlinkSync(file))
  } else if (id === 'simulators') {
    if (before.count) attempt(() => void run('/usr/bin/xcrun', ['simctl', 'delete', 'unavailable']))
  } else {
    for (const dir of folders(home, id)) {
      if (!safeFolder(home, dir)) continue
      let names: string[] = []
      attempt(() => void (names = readdirSync(dir)))
      // rmSync removes a link itself, never what it points to.
      for (const name of names) attempt(() => rmSync(join(dir, name), { recursive: true, force: true }))
    }
  }
  // Report what is actually gone, not what was asked for.
  return { id, freed: Math.max(0, before.bytes - measureRule(id, options).bytes), failed }
}
