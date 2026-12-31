// Read-only size measurement. Nothing in this file writes, moves or deletes.
import { readdirSync, readFileSync, statfsSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import type { Category, CategoryId, Disk, Inner, Part, ReadState, ScanProgress, SpaceResult } from '../shared/types.ts'
import { CHAT, combine, measureAll, missing, type Pool, type Rules } from './walk.ts'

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
  /** Threads to read with, given what they have to step over. Without it everything is read on this one. */
  pool?: (rules: Rules) => Pool
}

/** A folder, and its name when the part it belongs to is shown folder by folder. */
type Root = string | [name: string, path: string]
const pathOf = (root: Root) => (typeof root === 'string' ? root : root[1])

interface Spec {
  id: CategoryId
  /** Each part is a label and the folders it covers. */
  parts?: [string, Root[]][]
  /** Or: one part per entry inside these folders. */
  each?: string[]
}

/** Folders of downloaded or built things that tools make again. A name can stand for several folders. */
const DEPENDENCIES: [string, string[]][] = [
  ['npm', ['.npm']],
  ['Go 编译缓存', ['Library/Caches/go-build']],
  ['Go 模块', ['go/pkg']],
  ['pnpm', ['.pnpm-store', 'Library/pnpm', 'Library/Caches/pnpm']],
  ['Yarn', ['Library/Caches/Yarn']],
  ['Deno', ['Library/Caches/deno']],
  ['Gradle', ['.gradle']],
  ['Maven', ['.m2']],
  ['Rust（Cargo）', ['.cargo']],
  ['Python（pip）', ['Library/Caches/pip']],
  ['Homebrew', ['Library/Caches/Homebrew']],
  ['CocoaPods', ['Library/Caches/CocoaPods']],
  ['Playwright 浏览器', ['Library/Caches/ms-playwright']],
  ['其他工具的缓存', ['.cache']],
]

const UNNAMED = '没有名字的模拟器'
/** Every simulator with the name it has in Xcode, and its system: two of them are often called the same. */
function simulators(devices: string): Root[] {
  let ids: string[]
  try {
    ids = readdirSync(devices).filter((name) => /^[0-9A-F-]{36}$/i.test(name))
  } catch {
    // None, or not to be read: the whole folder is then measured as one.
    return []
  }
  return ids.map((id) => {
    const path = join(devices, id)
    let plist = ''
    try {
      plist = readFileSync(join(path, 'device.plist'), 'utf8')
    } catch {
      // Listed without its name.
    }
    const value = (key: string) => plist.match(new RegExp(`<key>${key}</key>\\s*<string>([^<]*)</string>`))?.[1]
    const name = value('name')?.replace(/&(amp|lt|gt|quot|apos);/g, (_, e: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" })[e]!)
    const system = value('runtime')?.match(/SimRuntime\.([A-Za-z]+)-([\d-]+)$/)
    return [name ? name + (system ? `（${system[1]} ${system[2].replaceAll('-', '.')}）` : '') : UNNAMED, path]
  })
}

export function specs(home: string, appDirs: string[]): Spec[] {
  const h = (p: string) => join(home, p)
  const dev = h('Library/Developer')
  return [
    {
      id: 'dev',
      parts: [
        ['模拟器数据', [...simulators(join(dev, 'CoreSimulator/Devices')), ['模拟器共用的文件', join(dev, 'CoreSimulator')]]],
        ['Xcode 构建产物', [['编译中间文件', join(dev, 'Xcode/DerivedData')], ['打包归档', join(dev, 'Xcode/Archives')]]],
        ['依赖缓存', DEPENDENCIES.flatMap(([name, paths]) => paths.map((p): Root => [name, h(p)]))],
        ['其他开发文件', [dev]],
      ],
    },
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
    { id: 'apps', each: appDirs },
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

export async function analyzeSpace(options: SpaceOptions): Promise<SpaceResult> {
  const { home, appDirs, only, onDone, onProgress, categoryTimeoutMs = 120_000 } = options
  const all = specs(home, appDirs)
  const rules: Rules = {
    never: [join(home, 'Library/Containers'), join(home, 'Library/Group Containers')],
    claimed: all.flatMap((s) => (s.parts ?? []).flatMap(([, roots]) => roots.map(pathOf))),
    cachesDir: join(home, 'Library/Caches'),
  }
  const seen = new Set<string>()
  const pool = options.pool?.(rules)

  const categories: Category[] = []
  try {
    for (const spec of all) {
      if (only && !only.includes(spec.id)) continue
      onProgress?.({ id: spec.id, bytes: 0 })
      const states: ReadState[] = []
      // The folders of the category, each with the part it counts towards.
      const names: string[] = []
      const roots: { part: number; path: string; name?: string }[] = []
      for (const [name, paths] of spec.parts ?? []) {
        names.push(name)
        // A cache folder of a chat app is skipped even when named as a root.
        for (const root of paths) {
          const path = pathOf(root)
          if (dirname(path) !== rules.cachesDir || !CHAT.test(basename(path))) roots.push({ part: names.length - 1, path, name: typeof root === 'string' ? undefined : root[0] })
        }
      }
      for (const dir of spec.each ?? []) {
        try {
          for (const name of readdirSync(dir)) {
            if (name.startsWith('.')) continue
            names.push(name.replace(/\.app$/, ''))
            roots.push({ part: names.length - 1, path: join(dir, name) })
          }
        } catch (e) {
          if (!missing(e)) states.push('denied')
        }
      }

      let told = 0
      const sizes = await measureAll(roots.map((r) => r.path), {
        rules,
        pool,
        seen,
        deadline: Date.now() + categoryTimeoutMs,
        // At most a few times a second, however fast the entries go by.
        tick: (bytes, root) => {
          const now = Date.now()
          if (now - told < 150) return
          told = now
          onProgress?.({ id: spec.id, bytes, part: names[roots[root].part] })
        },
      })

      const parts: Part[] = []
      names.forEach((name, part) => {
        const mine = sizes.filter((_, i) => roots[i].part === part)
        const inside: Inner[] = sizes.flatMap((s, i) => (roots[i].part === part && roots[i].name && (s.bytes > 0 || s.state === 'denied') ? [{ ...s, name: roots[i].name, key: relative(home, roots[i].path) }] : []))
        const state = combine(mine.map((s) => s.state))
        states.push(state)
        // An app that is in the folder is listed, whatever came of reading it.
        if (state !== 'absent' || spec.each) parts.push({ name, bytes: mine.reduce((n, s) => n + s.bytes, 0), state, ...(inside.length && { inside: inside.sort((a, b) => b.bytes - a.bytes) }) })
      })
      parts.sort((a, b) => b.bytes - a.bytes)
      const total = parts.reduce((n, p) => n + p.bytes, 0)
      const state = combine(states)
      categories.push({ id: spec.id, bytes: total, state, parts })
      onProgress?.({ id: spec.id, bytes: total, done: true, state, parts })
      onDone?.(spec.id)
    }
  } finally {
    pool?.close()
  }

  const disk = diskInfo(home)
  const unexplained = disk.total - disk.free - categories.reduce((n, c) => n + c.bytes, 0)
  return { ...disk, categories, other: Math.max(0, unexplained), overlap: unexplained < 0 }
}
