import type { Category, CategoryId, CleanId, CleanItem, CleanOutcome, SpaceResult } from '../shared/types'

/** The category each cleanable thing is counted in. */
export const TILE: Record<CleanId, CategoryId> = { devcache: 'dev', simulators: 'dev', leftovers: 'apps', browser: 'cache', logs: 'cache', trash: 'trash' }

/** The category the ring names: the biggest. Never the Trash, which is one row to tick. */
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

/** The parts of its category that what was deleted comes out of. */
const FROM: Record<CleanId, string[]> = { simulators: ['模拟器数据'], browser: ['应用缓存'], logs: ['日志'], devcache: ['依赖缓存', 'Xcode 构建产物'], leftovers: [], trash: ['废纸篓'] }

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
 * The result with what can be cleaned taken out of its categories. The ring draws that as a part of its own,
 * so the lists beside it must not count it a second time.
 */
export const kept = (result: SpaceResult, cards: CleanItem[]): SpaceResult => settle(result, cards.map((i) => ({ id: i.id, freed: i.bytes, failed: 0 })))

/** One part of the ring. `faint`: there, but not what the screen is about. */
export interface Arc {
  tone: 'other' | 'lead' | 'rest' | 'can'
  bytes: number
  faint?: boolean
}

/**
 * The ring of a result, clockwise from the top: what iSweep does not read, the biggest category, the other
 * categories together, and what can be cleaned. Of that last part, what is not ticked is faint.
 * The parts never add up to more than is used: copies that share storage would otherwise push the ring past it.
 */
export function ring(result: SpaceResult, lead: CategoryId, cards: CleanItem[], picked: CleanId[]): { arcs: Arc[]; others: number } {
  const left = kept(result, cards)
  const sum = (list: { bytes: number }[]) => list.reduce((n, i) => n + i.bytes, 0)
  const on = sum(cards.filter((i) => picked.includes(i.id)))
  const off = sum(cards) - on
  const rest = left.categories.filter((c) => c.id !== lead)
  const solid = [result.other, left.categories.find((c) => c.id === lead)?.bytes ?? 0, sum(rest)]
  const room = Math.max(0, result.total - result.free - on - off)
  const drawn = solid[0] + solid[1] + solid[2]
  const fit = drawn > room && drawn > 0 ? room / drawn : 1
  const arcs: Arc[] = [
    { tone: 'other', bytes: solid[0] * fit },
    { tone: 'lead', bytes: solid[1] * fit },
    { tone: 'rest', bytes: solid[2] * fit },
    { tone: 'can', bytes: on },
    { tone: 'can', bytes: off, faint: true },
  ]
  return { arcs, others: rest.filter((c) => c.bytes > 0).length }
}
