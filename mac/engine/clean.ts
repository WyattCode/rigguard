// Deleting. What may be removed is written here; callers pass only a rule id, never a path.
import { existsSync, lstatSync, readdirSync, realpathSync, rmSync, unlinkSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import type { CleanId, CleanItem, CleanOutcome, ReadState, Share } from '../shared/types.ts'
import type { Run } from './agents.ts'
import { combine, measureAll, sizeOf, type Pool } from './walk.ts'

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

/** What the rule matches right now, without its size. */
function match(id: CleanId, options: CleanOptions): { targets: Target[]; states: ReadState[] } {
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
  for (const path of paths) {
    const ino = inode(path)
    if (ino !== null) targets.push({ path, ino })
  }
  return { targets, states }
}

/** The folder something is counted under, below the home folder. */
const keyOf = (home: string, id: CleanId, path: string) => relative(home, id === 'simulators' ? path : dirname(path))

/** What a rule matches, folder by folder: for what is shown that way, or can be chosen that way. */
function shares(home: string, id: CleanId, targets: Target[], bytes: number[]): { from?: Share[] } {
  if (id !== 'devcache' && id !== 'simulators' && id !== 'browser') return {}
  const by = new Map<string, number>()
  targets.forEach((t, i) => {
    const key = keyOf(home, id, t.path)
    by.set(key, (by.get(key) ?? 0) + bytes[i])
  })
  return { from: [...by].map(([key, n]) => ({ key, bytes: n })) }
}

/**
 * A plan without the folders the person left out. It can only get smaller. A folder the plan does not know is an error,
 * not something to pass over: what was left out would then be deleted after all.
 */
export function without(home: string, plan: Plan, skip: string[]): Target[] {
  const known = new Set((plan.item.from ?? []).map((s) => s.key))
  if (skip.some((key) => !known.has(key))) throw new Error('清单已过期，没有删除任何内容。请重新扫描')
  return skip.length ? plan.targets.filter((t) => !skip.includes(keyOf(home, plan.item.id, t.path))) : plan.targets
}

/** What each rule would delete, and how much that is. With a pool the sizes are read on several threads. */
export async function planRules(ids: CleanId[], options: CleanOptions, pool?: Pool): Promise<Plan[]> {
  const found = ids.map((id) => ({ id, ...match(id, options) }))
  const sizes = await measureAll(found.flatMap((f) => f.targets.map((t) => t.path)), { pool, deadline: Date.now() + 180_000 })
  return found.map(({ id, targets, states }) => {
    const mine = sizes.splice(0, targets.length)
    return { item: { id, bytes: mine.reduce((n, s) => n + s.bytes, 0), count: targets.length, state: combine([...states, ...mine.map((s) => s.state)]), ...shares(options.home, id, targets, mine.map((s) => s.bytes)) }, targets }
  })
}

export const planRule = async (id: CleanId, options: CleanOptions, pool?: Pool): Promise<Plan> => (await planRules([id], options, pool))[0]

export const measureRule = async (id: CleanId, options: CleanOptions): Promise<CleanItem> => (await planRule(id, options)).item

/**
 * Deletes what is both in `planned` (what the person was shown) and still matched by the rule now.
 * Anything that appeared afterwards stays.
 */
export async function cleanRule(id: CleanId, options: CleanOptions, planned: Target[], pool?: Pool): Promise<CleanOutcome> {
  const { run } = options
  const shown = new Map(planned.map((t) => [t.path, t.ino]))
  const here = (list: Target[]) => list.filter((t) => shown.get(t.path) === t.ino)
  // Measured first, for the report. That takes a moment, so what is deleted is matched again right after it.
  const sized = here(match(id, options).targets)
  const sizes = await measureAll(sized.map((t) => t.path), { pool, deadline: Date.now() + 180_000 })
  const known = new Map(sized.map((t, i) => [t.path, sizes[i].bytes]))
  const chosen = here(match(id, options).targets)
  const before = chosen.map((t) => known.get(t.path) ?? 0)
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
  let failed = 0
  const freed = chosen.map((t, i) => {
    if (inode(t.path) !== t.ino) return before[i]
    failed++
    const left = sizeOf(t.path)
    // A folder that can no longer be read is not counted as emptied.
    return left.state === 'ok' || left.state === 'partial' ? Math.max(0, before[i] - left.bytes) : 0
  })
  return { id, freed: freed.reduce((n, b) => n + b, 0), failed, ...shares(options.home, id, chosen, freed) }
}
