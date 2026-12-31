import { sizeText } from './format.ts'
import type { Category, CategoryId, CleanId, CleanItem, CleanOutcome, Inner, Part, ReadState, Share, SpaceResult } from '../shared/types'

/** The category each cleanable thing is counted in. */
export const TILE: Record<CleanId, CategoryId> = { devcache: 'dev', simulators: 'dev', leftovers: 'apps', browser: 'cache', logs: 'cache', trash: 'trash' }

/** The biggest category. Never the Trash, which is one row to tick. */
export function leader(categories: Category[]): CategoryId {
  const best = categories.filter((c) => c.id !== 'trash').sort((a, b) => b.bytes - a.bytes)[0]
  return best && best.bytes > 0 ? best.id : 'dev'
}

export function share(bytes: number, used: number): string {
  if (used <= 0 || bytes <= 0) return ''
  const percent = (bytes / used) * 100
  return percent < 1 ? '占已用的不到 1%' : `占已用的 ${Math.round(percent)}%`
}

/**
 * Something that can be ticked: found, readable, and worth a row.
 * Under a megabyte frees nothing anyone would notice; leftover start-up files are counted, not weighed.
 */
export const tickable = (item: CleanItem) => item.state !== 'denied' && item.count > 0 && (item.id === 'leftovers' || item.bytes >= 1e6)

/** The parts of its category that what was deleted comes out of, when it does not say which folders. */
const FROM: Record<CleanId, string[]> = { simulators: ['模拟器数据'], browser: ['应用缓存'], logs: ['日志'], devcache: ['依赖缓存', 'Xcode 构建产物'], leftovers: [], trash: ['废纸篓'] }

/** Takes what was deleted from the folders of a part out of it. What belongs to none of them is left in `from`. */
function empty(part: Part, from: Share[]): Part {
  if (!part.inside) return part
  let gone = 0
  const inside = part.inside.map((i) => {
    let left = i.bytes
    for (const share of from) {
      if (share.key !== i.key && !share.key.startsWith(`${i.key}/`)) continue
      const cut = Math.min(left, share.bytes)
      share.bytes -= cut
      left -= cut
    }
    gone += i.bytes - left
    return left === i.bytes ? i : { ...i, bytes: left }
  })
  return gone > 0 ? { ...part, bytes: part.bytes - gone, inside } : part
}

/**
 * The result after a clean: what was deleted is taken out of its category, so nothing deleted is shown as still there.
 * The rest is as it was read; only a new analysis reads it again.
 */
export function settle(result: SpaceResult, outcomes: CleanOutcome[]): SpaceResult {
  const categories = result.categories.map((category) => {
    let parts = category.parts
    let gone = 0
    for (const o of outcomes) {
      if (TILE[o.id] !== category.id || o.freed <= 0) continue
      gone += o.freed
      let left = o.freed
      if (o.from) {
        const from = o.from.map((share) => ({ ...share }))
        parts = parts.map((p) => empty(p, from))
        left = from.reduce((n, share) => n + share.bytes, 0)
      }
      // In the order they are named: most of the developer caches are dependency caches.
      for (const name of FROM[o.id])
        parts = parts.map((p) => {
          if (left <= 0 || p.name !== name) return p
          const cut = Math.min(p.bytes, left)
          left -= cut
          return { ...p, bytes: p.bytes - cut }
        })
    }
    return gone > 0 ? { ...category, bytes: Math.max(0, category.bytes - gone), parts } : category
  })
  return { ...result, categories }
}

/**
 * The result with what can be cleaned taken out of its categories. The disk bar has a piece of its own for that,
 * so the others must not count it a second time.
 */
export const kept = (result: SpaceResult, cards: CleanItem[]): SpaceResult => settle(result, cards.map((i) => ({ id: i.id, freed: i.bytes, failed: 0, from: i.from })))

/** One of the things that take up the disk: a category, or on a Mac where developer files are most of it, one of the kinds of those. */
export type BlockId = CategoryId | 'simulators' | 'deps' | 'xcode'
export interface Block {
  id: BlockId
  title: string
  bytes: number
  state: ReadState
  /** What it is made of, largest first. */
  parts: Pick<Part, 'name' | 'bytes' | 'state'>[]
}

const KINDS: { id: BlockId; title: string; of: string[] }[] = [
  { id: 'simulators', title: '模拟器数据', of: ['模拟器数据'] },
  { id: 'deps', title: '依赖缓存', of: ['依赖缓存'] },
  { id: 'xcode', title: 'Xcode 和其他开发文件', of: ['Xcode 构建产物', '其他开发文件'] },
]

const SHORT: ReadState[] = ['timeout', 'denied', 'partial']
const biggest = <T extends { bytes: number }>(list: T[]) => [...list].sort((a, b) => b.bytes - a.bytes)

/** One tool can keep its files in several folders; it is still one line. Simulators are told apart even when they are called the same. */
function join(inside: Inner[]): Block['parts'] {
  const by = new Map<string, Block['parts'][number]>()
  for (const { name, bytes, state, key } of inside) {
    const at = key.includes('CoreSimulator/Devices/') ? key : name
    const had = by.get(at)
    by.set(at, had ? { name, bytes: had.bytes + bytes, state: had.state === state ? state : (SHORT.find((s) => s === had.state || s === state) ?? 'ok') } : { name, bytes, state })
  }
  return [...by.values()]
}

/**
 * What the list of the biggest things shows, largest first. The Trash is not among them: it is one row to tick.
 * `lead`: the biggest category. When that is the developer files they are shown kind by kind, or half the list would be one line.
 */
export function blocks(result: SpaceResult, lead: CategoryId, titles: Record<CategoryId, { title: string }>): Block[] {
  const list = result.categories.flatMap((c): Block[] => {
    if (c.id === 'trash') return []
    if (c.id !== 'dev' || lead !== 'dev') return [{ id: c.id, title: titles[c.id].title, bytes: c.bytes, state: c.state, parts: biggest(c.parts) }]
    return KINDS.map(({ id, title, of }) => {
      const parts = c.parts.filter((p) => of.includes(p.name))
      return {
        id,
        title,
        bytes: parts.reduce((n, p) => n + p.bytes, 0),
        state: SHORT.find((s) => parts.some((p) => p.state === s)) ?? 'ok',
        parts: biggest(join(parts.flatMap((p) => p.inside ?? [{ ...p, key: p.name }]))),
      }
    })
  })
  return biggest(list.filter((b) => b.bytes > 0 || b.state === 'denied'))
}

/** Counted apart wherever simulators are counted: it is not one of them. */
const SHARED = '模拟器共用的文件'
const sims = (block: Block) => block.parts.filter((p) => p.name !== SHARED && p.bytes > 0).length

/** How many things there are in a block, counted the same way as in its line in the list. */
export function inside(block: Block): string {
  const parts = block.parts.filter((p) => p.bytes > 0 || p.state === 'denied')
  if (block.id === 'apps') return ` ${parts.length} 个应用`
  const n = block.id === 'simulators' ? sims(block) : 0
  if (n > 0) return ` ${n} 个模拟器${parts.length > n ? '和它们共用的文件' : ''}`
  return ` ${parts.length} 项`
}

/** What a block mostly is, in the few words there is room for. */
export function gist(block: Block): string {
  if (block.state === 'denied') return '没有权限'
  if (block.state === 'timeout') return '文件太多，没有扫完'
  if (block.state === 'partial') return '部分没有权限，实际更大'
  if (block.id === 'simulators') {
    const n = sims(block)
    if (n > 0) return `${n} 个模拟器`
  }
  const top = block.parts.filter((p) => p.bytes > 0).slice(0, 2)
  return top.map((p) => `${p.name} ${sizeText(p.bytes)}`).join('，')
}

/** The programs behind the folders a clean is made of. */
const NAMES: [RegExp, string, string][] = [
  [/^\.npm\//, 'npm', '已下载的安装包'],
  [/\/pip$/, 'pip', '已下载的安装包'],
  [/\/Homebrew$/, 'Homebrew', '已下载的安装包'],
  [/\/Yarn$/, 'Yarn', '已下载的安装包'],
  [/^\.gradle\//, 'Gradle', '依赖和构建缓存'],
  [/^\.cargo\//, 'Cargo', '已下载的依赖'],
  [/\/DerivedData$/, 'Xcode 构建产物', '下次构建会慢一些'],
  [/\/Google\/Chrome$/, 'Google Chrome', '网页缓存'],
  [/\/Microsoft Edge$/, 'Microsoft Edge', '网页缓存'],
  [/\/Brave-Browser$/, 'Brave', '网页缓存'],
  [/\/Firefox\//, 'Firefox', '网页缓存'],
]

/** One program's share of something that can be cleaned: what can be left out of it. */
export interface Slice {
  name: string
  line: string
  bytes: number
  /** Its folders. Firefox has one for each profile. */
  keys: string[]
}

/** The program a folder belongs to. A folder without a name here goes by its path: nothing is deleted that was not on the list. */
const programOf = (key: string): [name: string, line: string] => {
  const known = NAMES.find(([like]) => like.test(key))
  return known ? [known[1], known[2]] : [`~/${key}`, '']
}

/** What something that can be cleaned is made of, largest first. */
export function slices(item: CleanItem): Slice[] {
  const by = new Map<string, Slice>()
  if (item.id !== 'devcache' && item.id !== 'browser') return []
  for (const { key, bytes } of item.from ?? []) {
    const [name, line] = programOf(key)
    const had = by.get(name)
    if (had) by.set(name, { ...had, bytes: had.bytes + bytes, keys: [...had.keys, key] })
    else by.set(name, { name, line, bytes, keys: [key] })
  }
  return biggest([...by.values()])
}

/** How much of it goes, without the folders that were left out. */
export const after = (item: CleanItem, skip: string[]) => Math.max(0, item.bytes - (item.from ?? []).reduce((n, s) => n + (skip.includes(s.key) ? s.bytes : 0), 0))

export interface Picks {
  picked: CleanId[]
  /** The folders left out of what is picked. */
  skip: string[]
}

/** The programs behind some folders. */
export const programs = (keys: string[]) => [...new Set(keys.map((k) => programOf(k)[0]))]

/**
 * What is ticked in a list that has just been measured, of what was wanted before. Something with nothing left to take is not ticked.
 * `left`: the programs that were left out. By name, not by folder: a program that has got another folder since stays out with all of them.
 */
export function settlePicks(items: CleanItem[], wanted: CleanId[], left: string[]): Picks {
  const out = (i: CleanItem) => (i.from ?? []).map((s) => s.key).filter((k) => left.includes(programOf(k)[0]))
  const listed = items.filter((i) => wanted.includes(i.id) && tickable(i) && !(i.from?.length && out(i).length === i.from.length))
  return { picked: listed.map((i) => i.id), skip: listed.flatMap(out) }
}

/**
 * Programs that were not on the list yet when some of it was chosen by hand. Nobody has ticked them, so they stay out as well.
 * Something that is ticked as a whole goes as a whole: its total is what is confirmed.
 */
export function newcomers(items: CleanItem[], shown: CleanItem[], left: string[]): string[] {
  return items.flatMap((i) => {
    const before = programs((shown.find((s) => s.id === i.id)?.from ?? []).map((s) => s.key))
    if (!before.some((name) => left.includes(name))) return []
    return programs((i.from ?? []).map((s) => s.key)).filter((name) => !before.includes(name) && !left.includes(name))
  })
}

/** Ticks some folders of one thing, or leaves them out. With the last of them the whole thing goes, and with the first it comes back. */
export function turnFolders(item: CleanItem, keys: string[], now: Picks): Picks {
  const mine = (item.from ?? []).map((s) => s.key)
  const others = now.skip.filter((k) => !mine.includes(k))
  if (!now.picked.includes(item.id)) return { picked: [...now.picked, item.id], skip: [...others, ...mine.filter((k) => !keys.includes(k))] }
  const was = now.skip.filter((k) => mine.includes(k))
  const skip = keys.every((k) => was.includes(k)) ? was.filter((k) => !keys.includes(k)) : [...new Set([...was, ...keys])]
  if (mine.every((k) => skip.includes(k))) return { picked: now.picked.filter((id) => id !== item.id), skip: others }
  return { picked: now.picked, skip: [...others, ...skip] }
}
