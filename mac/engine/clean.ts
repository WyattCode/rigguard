// Deleting. What may be removed is written here; callers pass only a rule id, never a path.
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs'
import { basename, join, relative } from 'node:path'
import type { CleanId, CleanItem, CleanOutcome, ReadState } from '../shared/types.ts'
import type { Run } from './agents.ts'
import { combine, sizeOf } from './space.ts'

/** One thing a rule would delete. The inode tells a later item with the same name apart. */
export interface Target {
  path: string
  ino: number
}

/** What a rule matches at one moment: the numbers shown, and exactly the things behind them. */
export interface Plan {
  item: CleanItem
  targets: Target[]
}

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
  state: ReadState
}

/** Simulator devices whose system version is no longer installed. */
function unavailableSimulators({ home, run }: CleanOptions): Simulators {
  const devices = join(home, 'Library/Developer/CoreSimulator/Devices')
  // Without this folder, calling xcrun could pop up an offer to install developer tools.
  if (!existsSync(devices)) return { udids: [], state: 'absent' }
  try {
    const list = JSON.parse(run('/usr/bin/xcrun', ['simctl', 'list', 'devices', '--json'])) as {
      devices: Record<string, { udid: string; isAvailable?: boolean }[]>
    }
    const udids = Object.values(list.devices)
      .flat()
      .filter((d) => d.isAvailable === false && /^[0-9A-F-]+$/i.test(d.udid))
      .map((d) => d.udid)
    return { udids, state: 'ok' }
  } catch {
    return { udids: [], state: 'denied' }
  }
}

const inode = (path: string): number | null => {
  try {
    return lstatSync(path).ino
  } catch {
    return null
  }
}

/** The entries directly inside each of the rule's folders. */
function entries(home: string, id: CleanId): { paths: string[]; states: ReadState[] } {
  const paths: string[] = []
  const states: ReadState[] = []
  for (const dir of folders(home, id)) {
    if (!existsSync(dir)) continue
    if (!safeFolder(home, dir)) {
      states.push('denied')
      continue
    }
    try {
      for (const name of readdirSync(dir)) paths.push(join(dir, name))
      states.push('ok')
    } catch {
      states.push('denied')
    }
  }
  return { paths, states }
}

export function planRule(id: CleanId, options: CleanOptions): Plan {
  const { home } = options
  let paths: string[]
  let states: ReadState[]
  if (id === 'logs') {
    const logs = oldLogs(home, options.now ?? Date.now())
    paths = logs.files
    states = [logs.state]
  } else if (id === 'simulators') {
    const s = unavailableSimulators(options)
    paths = s.udids.map((udid) => join(home, 'Library/Developer/CoreSimulator/Devices', udid))
    states = [s.state]
  } else {
    ;({ paths, states } = entries(home, id))
  }
  const targets: Target[] = []
  let bytes = 0
  for (const path of paths) {
    const ino = inode(path)
    if (ino === null) continue
    const size = sizeOf(path)
    bytes += size.bytes
    states.push(size.state)
    targets.push({ path, ino })
  }
  return { item: { id, bytes, count: targets.length, state: combine(states) }, targets }
}

export const measureRule = (id: CleanId, options: CleanOptions): CleanItem => planRule(id, options).item

/**
 * Deletes what is both in `planned` (what the person was shown) and still matched by the rule now.
 * Anything that appeared afterwards stays.
 */
export function cleanRule(id: CleanId, options: CleanOptions, planned: Target[]): CleanOutcome {
  const { run } = options
  const shown = new Map(planned.map((t) => [t.path, t.ino]))
  const chosen = planRule(id, options).targets.filter((t) => shown.get(t.path) === t.ino)
  const before = chosen.map((t) => sizeOf(t.path).bytes)
  const attempt = (fn: () => void) => {
    try {
      fn()
    } catch {
      // Whether it is gone is checked below.
    }
  }
  if (id === 'simulators') {
    const udids = chosen.map((t) => basename(t.path))
    if (udids.length) attempt(() => void run('/usr/bin/xcrun', ['simctl', 'delete', ...udids]))
  } else {
    // rmSync removes a link itself, never what it points to.
    for (const t of chosen) attempt(() => (id === 'logs' ? unlinkSync(t.path) : rmSync(t.path, { recursive: true, force: true })))
  }
  // Report what is actually gone, not what was asked for.
  let freed = 0
  let failed = 0
  chosen.forEach((t, i) => {
    if (inode(t.path) !== t.ino) {
      freed += before[i]
      return
    }
    failed++
    const left = sizeOf(t.path)
    // A folder that can no longer be read is not counted as emptied.
    if (left.state === 'ok' || left.state === 'partial') freed += Math.max(0, before[i] - left.bytes)
  })
  return { id, freed, failed }
}
