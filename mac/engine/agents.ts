// Read-only list of third-party background items. The only commands run are plutil (to read a plist)
// and launchctl's print/list subcommands.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readlinkSync, statSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { BackgroundItem, BackgroundList, Group, RunState, Scope } from '../shared/types.ts'
import { describe, KEEP, target } from './catalog.ts'

export type Run = (cmd: string, args: string[]) => string

export const run: Run = (cmd, args) =>
  execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: cmd === '/usr/bin/xcrun' ? 180_000 : 10_000, maxBuffer: 8 << 20 })

/** Used with a made-up home folder: commands that only read are allowed, everything else is refused. */
export const readOnly: Run = (cmd, args) => {
  const reads =
    cmd === '/usr/bin/plutil' ||
    (cmd === '/bin/launchctl' && ['list', 'print', 'print-disabled'].includes(args[0]))
  if (!reads) throw new Error('示例模式下不执行改动')
  return run(cmd, args)
}

export interface AgentOptions {
  home: string
  /** The machine-wide Library folder, normally /Library. */
  library: string
  appDirs: string[]
  uid: number
  run?: Run
}

interface Plist {
  Label?: string
  Program?: string
  ProgramArguments?: string[]
  RunAtLoad?: boolean
  KeepAlive?: unknown
  Disabled?: boolean
  CFBundleIdentifier?: string
  CFBundleName?: string
  CFBundleDisplayName?: string
}

function readPlist(file: string, exec: Run): Plist | null {
  try {
    return JSON.parse(exec('/usr/bin/plutil', ['-convert', 'json', '-o', '-', file])) as Plist
  } catch {
    // JSON cannot hold dates or raw data; fall back to the few keys needed.
    const one = (key: string) => {
      try {
        return exec('/usr/bin/plutil', ['-extract', key, 'raw', '-o', '-', file]).trim()
      } catch {
        return undefined
      }
    }
    const Label = one('Label')
    const CFBundleIdentifier = one('CFBundleIdentifier')
    if (!Label && !CFBundleIdentifier) return null
    return { Label, CFBundleIdentifier, Program: one('Program') ?? one('ProgramArguments.0'), CFBundleName: one('CFBundleName') }
  }
}

/** `"label" => disabled` on current macOS, `"label" => true` on older releases. */
export function parseDisabled(text: string): Set<string> {
  const out = new Set<string>()
  for (const m of text.matchAll(/"([^"]+)"\s*=>\s*(disabled|true)\b/g)) out.add(m[1])
  return out
}

/** `launchctl list` prints: PID, last exit status, label. */
export function parseList(text: string): Map<string, boolean> {
  const out = new Map<string, boolean>()
  for (const line of text.split('\n').slice(1)) {
    const [pid, , label] = line.split('\t')
    if (label) out.set(label, pid !== '-')
  }
  return out
}

const attempt = <T>(fn: () => T): T | null => {
  try {
    return fn()
  } catch {
    return null
  }
}

function entries(dir: string, unreadable: string[]): string[] {
  try {
    return readdirSync(dir).filter((n) => !n.startsWith('.'))
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== 'ENOENT') unreadable.push(dir)
    return []
  }
}

/** True only when the file is certainly gone; a permission error does not count. */
function gone(path: string): boolean {
  try {
    statSync(path)
    return false
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === 'ENOENT'
  }
}

/** True when the path leads into /Volumes, directly or through links: that disk may simply be unplugged. */
function onOtherVolume(path: string): boolean {
  let rest = path.split('/').filter(Boolean)
  let done = '/'
  let links = 0
  while (rest.length) {
    const next = join(done, rest.shift()!)
    if (next.startsWith('/Volumes/')) return true
    let target: string
    try {
      target = readlinkSync(next)
    } catch {
      done = next
      continue
    }
    // Going in circles: cannot tell, so do not call it gone.
    if (++links > 32) return true
    rest = resolve(done, target).split('/').filter(Boolean).concat(rest)
    done = '/'
  }
  return false
}

const appNameIn = (path: string) => /\/([^/]+)\.app(\/|$)/.exec(path)?.[1]
/** The outermost .app holding a path, if it is there. */
const appHolding = (path: string | undefined) => {
  const found = path?.startsWith('/') ? /^(.*?\.app)(\/|$)/.exec(path)?.[1] : undefined
  return found && existsSync(found) ? found : undefined
}
const idFor = (file: string) => createHash('sha1').update(file).digest('hex').slice(0, 16)

export function listBackground(options: AgentOptions): BackgroundList {
  const { home, library, appDirs, uid } = options
  const exec = options.run ?? run
  const unreadable: string[] = []

  const gui = attempt(() => parseList(exec('/bin/launchctl', ['list'])))
  const offGui = attempt(() => parseDisabled(exec('/bin/launchctl', ['print-disabled', `gui/${uid}`])))
  const offSystem = attempt(() => parseDisabled(exec('/bin/launchctl', ['print-disabled', 'system'])))

  const stateOf = (label: string, scope: Scope, plistDisabled: boolean): RunState => {
    const off = scope === 'daemon' ? offSystem : offGui
    if (off?.has(label)) return 'disabled'
    if (scope === 'daemon') {
      const text = attempt(() => exec('/bin/launchctl', ['print', `system/${label}`]))
      if (text === null) return plistDisabled ? 'disabled' : 'unknown'
      return /state = running/.test(text) ? 'running' : 'idle'
    }
    if (!gui) return 'unknown'
    const running = gui.get(label)
    if (running === undefined) return plistDisabled ? 'disabled' : 'notLoaded'
    return running ? 'running' : 'idle'
  }

  const apps: { name: string; path: string }[] = []
  for (const dir of appDirs) {
    for (const name of entries(dir, unreadable)) {
      if (name.endsWith('.app')) apps.push({ name: name.slice(0, -4), path: join(dir, name) })
    }
  }

  const items: BackgroundItem[] = []
  /** Names taken from an app that was found on disk, as opposed to a bare identifier. */
  const owners = new Set<string>()
  const add = (item: {
    file: string
    label: string
    scope: Scope
    program?: string
    owner?: string
    plist?: Plist
    state: RunState
  }) => {
    if (item.label.startsWith('com.apple.')) return
    // A program on an external drive that is not plugged in is not an uninstalled one.
    const orphan = !!item.program && item.program.startsWith('/') && !onOtherVolume(item.program) && gone(item.program)
    const known = describe(item.label)
    const owner = item.owner ?? (item.program ? appNameIn(item.program) : undefined)
    const keep = KEEP.test(`${item.label} ${owner ?? ''}`)
    if (owner) owners.add(owner)
    // The launcher's own arguments say what a script item really runs.
    const runs = target(item.program, item.plist?.ProgramArguments?.slice(1) ?? [])

    let group: Group = 'closable'
    if (orphan) group = 'look'
    else if (item.scope !== 'user' || keep) group = 'keep'
    else if (!known && !owner) group = 'look'

    const kind = item.plist?.KeepAlive ? '一直在后台运行' : item.plist?.RunAtLoad ? '登录或开机时启动' : '按需启动'
    let note = known?.note ?? (owner ? `属于 ${owner}` : '没有收录它的说明')
    if (orphan) note = '它要运行的程序已经不在了'
    else if (keep) note = '远程控制、输入法或安全类软件，不建议关闭'
    else if (item.scope === 'embedded') note = '只能在系统设置里开关'
    else if (item.scope !== 'user') note = `系统级，改动需要管理员权限。${note}`

    items.push({
      id: idFor(item.file),
      name: known ? (known.each ? `${known.name} · ${item.label.replace(known.match, '') || item.label}` : known.name) : (owner ?? item.label),
      // One app often ships several helpers; the end of the identifier tells them apart.
      what: item.scope === 'embedded' ? `内嵌组件 ${item.label.split('.').pop()}` : (known?.what ?? kind),
      note,
      label: item.label,
      file: item.file,
      app: appHolding(item.program) ?? appHolding(item.file) ?? apps.find((a) => a.name === owner)?.path,
      program: runs?.startsWith(`${home}/`) ? `~${runs.slice(home.length)}` : runs,
      scope: item.scope,
      state: item.state,
      group,
      orphan,
      keep,
      canClose: item.scope === 'user' && group !== 'keep' && !orphan && item.state !== 'disabled' && item.state !== 'unknown',
    })
  }

  const sources: [string, Scope][] = [
    [join(home, 'Library/LaunchAgents'), 'user'],
    [join(library, 'LaunchAgents'), 'globalAgent'],
    [join(library, 'LaunchDaemons'), 'daemon'],
  ]
  for (const [dir, scope] of sources) {
    for (const name of entries(dir, unreadable)) {
      if (!name.endsWith('.plist')) continue
      const file = join(dir, name)
      const plist = readPlist(file, exec)
      if (!plist) {
        unreadable.push(file)
        continue
      }
      const label = plist.Label ?? basename(name, '.plist')
      add({
        file,
        label,
        scope,
        plist,
        program: plist.Program ?? plist.ProgramArguments?.[0],
        state: stateOf(label, scope, !!plist.Disabled),
      })
    }
  }

  // Helpers shipped inside an app. Their on/off state is only readable by an administrator, so it is not guessed.
  for (const app of apps) {
    const lib = join(app.path, 'Contents/Library')
    if (!existsSync(lib)) continue
    for (const name of entries(join(lib, 'LoginItems'), unreadable)) {
      if (!name.endsWith('.app')) continue
      const file = join(lib, 'LoginItems', name)
      const info = readPlist(join(file, 'Contents/Info.plist'), exec)
      add({ file, label: info?.CFBundleIdentifier ?? name.slice(0, -4), scope: 'embedded', owner: app.name, state: 'unknown' })
    }
    for (const folder of ['LaunchAgents', 'LaunchDaemons']) {
      for (const name of entries(join(lib, folder), unreadable)) {
        if (!name.endsWith('.plist')) continue
        const file = join(lib, folder, name)
        const plist = readPlist(file, exec)
        add({ file, label: plist?.Label ?? basename(name, '.plist'), scope: 'embedded', owner: app.name, plist: plist ?? undefined, state: 'unknown' })
      }
    }
  }

  // An item known only by its identifier often belongs to an app found above: so.example.tern.login and Tern.
  // Only a whole part of the identifier counts, and only names long enough not to match by accident.
  for (const item of items) {
    if (item.name !== item.label) continue
    const parts = item.label.toLowerCase().split(/[.\-_]/)
    const owner = [...owners].find((o) => o.length >= 4 && parts.includes(o.toLowerCase()))
    if (!owner) continue
    item.name = owner
    item.app ??= apps.find((a) => a.name === owner)?.path
    if (item.note === '没有收录它的说明') item.note = `看标识像是 ${owner} 的组件，没有收录它的说明`
  }

  items.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
  return { items, unreadable }
}
