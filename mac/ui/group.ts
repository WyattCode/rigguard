import type { BackgroundItem, Group } from '../shared/types'

/** The background items of one program. */
export interface AppGroup {
  key: string
  name: string
  group: Group
  items: BackgroundItem[]
}

// A program with parts of several kinds is listed once, where it most needs attention.
const RANK: Record<Group, number> = { look: 0, closable: 1, keep: 2 }

/** One row per program, in the order the items came. */
export function groupItems(items: BackgroundItem[]): AppGroup[] {
  const out = new Map<string, AppGroup>()
  for (const item of items) {
    const found = out.get(item.name)
    if (!found) out.set(item.name, { key: item.name, name: item.name, group: item.group, items: [item] })
    else {
      found.items.push(item)
      if (RANK[item.group] < RANK[found.group]) found.group = item.group
    }
  }
  return [...out.values()]
}

/** The one short line under a row's name. Anything longer belongs under 详情. */
export function rowLine({ group, items }: AppGroup): string {
  const [first] = items
  const closable = items.filter((i) => i.canClose).length
  if (items.some((i) => i.orphan)) return '要运行的程序已经不在了'
  const parts = items.length > 1 ? `${items.length} 个组件` : ''
  if (parts && closable > 0 && closable < items.length) return `${parts}，开关只管其中 ${closable} 个`
  if (group === 'look') return parts ? `认不出来源 · ${parts}` : '认不出来源'
  if (group === 'closable') return parts || first.note
  const why = items.some((i) => i.keep)
    ? '远程控制、输入法或安全类，建议保留'
    : items.every((i) => i.scope === 'embedded')
      ? '只能在系统设置里开关'
      : items.every((i) => i.scope !== 'user')
        ? '系统级，需要管理员权限'
        : first.note
  return parts ? `${why} · ${parts}` : why
}

export const STATE: Record<BackgroundItem['state'], string> = {
  running: '运行中',
  idle: '待命中',
  notLoaded: '没在运行',
  disabled: '已停用',
  unknown: '状态未知',
}

/** One line for a row that may stand for several parts. `queued` holds the ids about to be closed. */
export function rowStatus(items: BackgroundItem[], queued: string[]): { text: string; running: boolean } {
  const waiting = items.filter((i) => i.canClose && queued.includes(i.id)).length
  const closable = items.filter((i) => i.canClose).length
  if (waiting > 0) return { text: waiting === closable && items.length === 1 ? '将关闭' : waiting === closable ? `将关闭 ${waiting} 个` : `将关闭其中 ${waiting} 个`, running: false }
  if (items.length === 1) return { text: STATE[items[0].state], running: items[0].state === 'running' }
  // A part inside an app has no readable state; it says nothing about the rest.
  const read = items.filter((i) => i.scope !== 'embedded')
  const count = (state: BackgroundItem['state']) => read.filter((i) => i.state === state).length
  const running = count('running')
  const disabled = count('disabled')
  if (running > 0) return { text: disabled > 0 ? `${running} 个运行中，${disabled} 个已停用` : `${running} 个运行中`, running: true }
  if (read.length === 0 || count('unknown') === read.length) return { text: '状态未知', running: false }
  if (disabled === read.length) return { text: '已停用', running: false }
  if (disabled > 0) return { text: `${disabled} 个已停用`, running: false }
  return { text: count('idle') > 0 ? '待命中' : '没在运行', running: false }
}

/** The note under a row's name. Parts of one program can differ; then the first that is not just an in-app part speaks, and says so. */
export function rowNote(items: BackgroundItem[]): string {
  const notes = [...new Set(items.map((i) => i.note))]
  if (notes.length === 1) return notes[0]
  const lead = items.find((i) => i.scope !== 'embedded') ?? items[0]
  return `${lead.note}。各组件情况不同，见下面每一项`
}
