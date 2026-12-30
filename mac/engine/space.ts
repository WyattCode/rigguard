// Read-only size measurement. Nothing in this file writes, moves or deletes.
import { lstatSync, readdirSync, statfsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import type { Category, CategoryId, Disk, Part, ReadState, ScanProgress, SpaceResult } from '../shared/types.ts'

export interface SpaceOptions {
  home: string
  /** Where installed applications live. */
  appDirs: string[]
  /** Stop a category after this long and mark it incomplete. */
  categoryTimeoutMs?: number
  only?: CategoryId[]
  onDone?: (id: CategoryId) => void
  /** Called a few times a second while a category is being read, and once when it is done. */
  onProgress?: (progress: ScanProgress) => void
}

/** Cache folders of chat apps are never opened: they can hold received files. */
const CHAT = /wechat|xinwechat|wxwork|wecom|com\.tencent\.(xin|qq|wework)|^qq$|dingtalk|feishu|lark|telegram|whatsapp|slack|discord|signal|skype|teams/i

interface Walk {
  never: Set<string>
  /** Roots that belong to one specific part; a broader walk steps over them. */
  claimed: Set<string>
  /** Hard-linked files already counted. */
  seen: Set<string>
  cachesDir: string
  deadline: number
  /** Told the size read so far in the walk that is running, every thousand entries or so. */
  tick?: (bytes: number) => void
}

const refused = (e: unknown) => ['EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '')
const missing = (e: unknown) => ['ENOENT', 'ENOTDIR'].includes((e as NodeJS.ErrnoException).code ?? '')

/** Size on disk of everything under `root`. Symlinks are not followed and other volumes are not entered. */
function measure(root: string, walk: Walk): { bytes: number; state: ReadState } {
  if (walk.never.has(root)) return { bytes: 0, state: 'absent' }
  let top
  try {
    top = lstatSync(root)
  } catch (e) {
    return { bytes: 0, state: missing(e) ? 'absent' : 'denied' }
  }
  if (!top.isDirectory()) return { bytes: top.blocks * 512, state: 'ok' }

  let bytes = 0
  let holes = false
  const queue = [root]
  let visited = 0
  while (queue.length) {
    const dir = queue.pop()!
    let names: string[]
    try {
      names = readdirSync(dir)
    } catch (e) {
      if (dir === root && refused(e)) return { bytes: 0, state: 'denied' }
      if (!missing(e)) holes = true
      continue
    }
    for (const name of names) {
      if ((++visited & 1023) === 0) {
        if (Date.now() > walk.deadline) return { bytes, state: 'timeout' }
        walk.tick?.(bytes)
      }
      const path = join(dir, name)
      if (walk.never.has(path) || walk.claimed.has(path)) continue
      if (dir === walk.cachesDir && CHAT.test(name)) continue
      let st
      try {
        st = lstatSync(path)
      } catch (e) {
        if (!missing(e)) holes = true
        continue
      }
      if (st.dev !== top.dev) continue
      if (st.isDirectory()) {
        queue.push(path)
        continue
      }
      if (st.nlink > 1) {
        const key = `${st.dev}:${st.ino}`
        if (walk.seen.has(key)) continue
        walk.seen.add(key)
      }
      bytes += st.blocks * 512
    }
  }
  return { bytes, state: holes ? 'partial' : 'ok' }
}

/** Size of one file or folder, with the same rules as the analysis. */
export const sizeOf = (path: string) => measure(path, { never: new Set(), claimed: new Set(), seen: new Set(), cachesDir: '', deadline: Date.now() + 60_000 })

export function combine(states: ReadState[]): ReadState {
  const real = states.filter((s) => s !== 'absent')
  if (!real.length) return 'absent'
  if (real.includes('timeout')) return 'timeout'
  if (real.every((s) => s === 'denied')) return 'denied'
  return real.every((s) => s === 'ok') ? 'ok' : 'partial'
}

interface Spec {
  id: CategoryId
  /** Each part is a label and the folders it covers. */
  parts?: [string, string[]][]
  /** Or: one part per entry inside these folders. */
  each?: string[]
}

export function specs(home: string, appDirs: string[]): Spec[] {
  const h = (p: string) => join(home, p)
  const dev = h('Library/Developer')
  return [
    {
      id: 'dev',
      parts: [
        ['模拟器数据', [join(dev, 'CoreSimulator')]],
        ['Xcode 构建产物', [join(dev, 'Xcode/DerivedData'), join(dev, 'Xcode/Archives')]],
        [
          '依赖缓存',
          ['.npm', '.cache', '.gradle', '.cargo', '.m2', '.pnpm-store', 'Library/pnpm', 'go/pkg']
            .concat(['pip', 'Homebrew', 'Yarn', 'CocoaPods', 'ms-playwright', 'pnpm', 'go-build', 'deno'].map((n) => `Library/Caches/${n}`))
            .map(h),
        ],
        ['其他开发文件', [dev]],
      ],
    },
    { id: 'apps', each: appDirs },
    {
      id: 'personal',
      parts: [
        ['下载', [h('Downloads')]],
        ['文稿', [h('Documents')]],
        ['桌面', [h('Desktop')]],
        ['图片', [h('Pictures')]],
        ['影片', [h('Movies')]],
        ['音乐', [h('Music')]],
      ],
    },
    {
      id: 'cache',
      parts: [
        ['应用缓存', [h('Library/Caches')]],
        ['日志', [h('Library/Logs')]],
      ],
    },
    { id: 'trash', parts: [['废纸篓', [h('.Trash')]]] },
  ]
}

export function diskInfo(path: string): Disk {
  const s = statfsSync(path)
  return { total: s.blocks * s.bsize, free: s.bavail * s.bsize }
}

export function analyzeSpace(options: SpaceOptions): SpaceResult {
  const { home, appDirs, only, onDone, onProgress, categoryTimeoutMs = 120_000 } = options
  const all = specs(home, appDirs)
  const walk: Walk = {
    never: new Set([join(home, 'Library/Containers'), join(home, 'Library/Group Containers')]),
    claimed: new Set(all.flatMap((s) => (s.parts ?? []).flatMap(([, roots]) => roots))),
    seen: new Set(),
    cachesDir: join(home, 'Library/Caches'),
    deadline: 0,
  }

  const categories: Category[] = []
  for (const spec of all) {
    if (only && !only.includes(spec.id)) continue
    walk.deadline = Date.now() + categoryTimeoutMs
    let parts: Part[] = []
    const states: ReadState[] = []
    // What finished walks of this category found; the running walk reports on top of it.
    let bytes = 0
    let part: string | undefined
    let told = 0
    // At most a few times a second, however fast the entries go by.
    const tell = (running = 0) => {
      const now = Date.now()
      if (now - told < 150) return
      told = now
      onProgress?.({ id: spec.id, bytes: bytes + running, part })
    }
    walk.tick = tell
    const sized = (root: string) => {
      const size = measure(root, walk)
      bytes += size.bytes
      // Many small folders never reach a tick of their own; say where things stand after each.
      tell()
      return size
    }
    onProgress?.({ id: spec.id, bytes: 0 })
    if (spec.parts) {
      for (const [name, roots] of spec.parts) {
        part = name
        const sizes = roots.map((root) => {
          // A cache folder of a chat app is skipped even when named as a root.
          if (dirname(root) === walk.cachesDir && CHAT.test(basename(root))) return { bytes: 0, state: 'absent' as const }
          return sized(root)
        })
        const state = combine(sizes.map((s) => s.state))
        states.push(state)
        if (state !== 'absent') parts.push({ name, bytes: sizes.reduce((n, s) => n + s.bytes, 0), state })
      }
    } else {
      for (const dir of spec.each!) {
        let names: string[]
        try {
          names = readdirSync(dir)
        } catch (e) {
          if (!missing(e)) states.push('denied')
          continue
        }
        for (const name of names) {
          if (name.startsWith('.')) continue
          part = name.replace(/\.app$/, '')
          const size = sized(join(dir, name))
          states.push(size.state)
          parts.push({ name: name.replace(/\.app$/, ''), bytes: size.bytes, state: size.state })
        }
      }
    }
    parts.sort((a, b) => b.bytes - a.bytes)
    const total = parts.reduce((n, p) => n + p.bytes, 0)
    const state = combine(states)
    categories.push({ id: spec.id, bytes: total, state, parts })
    walk.tick = undefined
    onProgress?.({ id: spec.id, bytes: total, done: true, state, parts })
    onDone?.(spec.id)
  }

  const disk = diskInfo(home)
  const unexplained = disk.total - disk.free - categories.reduce((n, c) => n + c.bytes, 0)
  return { ...disk, categories, other: Math.max(0, unexplained), overlap: unexplained < 0 }
}
