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

/** Whether anything of it starts by itself. What has lost its program does not, though its start-up file is still there. */
export const startsUp = ({ items }: AppGroup) => items.some((i) => i.state !== 'disabled' && !i.orphan)

/** The one short line under a row's name. Anything longer belongs under 详情. */
export function rowLine({ group, items }: AppGroup): string {
  const [first] = items
  const closable = items.filter((i) => i.canClose).length
  if (items.some((i) => i.orphan)) return '对应的程序已不存在'
  const parts = items.length > 1 ? `${items.length} 个组件` : ''
  if (parts && closable > 0 && closable < items.length) return `${parts}，其中 ${closable} 个可以关闭`
  if (group === 'look') return parts ? `来源不明 · ${parts}` : '来源不明'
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
  disabled: '已关闭',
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
  if (running > 0) return { text: disabled > 0 ? `${running} 个运行中，${disabled} 个已关闭` : `${running} 个运行中`, running: true }
  if (read.length === 0 || count('unknown') === read.length) return { text: '状态未知', running: false }
  if (disabled === read.length) return { text: '已关闭', running: false }
  if (disabled > 0) return { text: `${disabled} 个已关闭`, running: false }
  return { text: count('idle') > 0 ? '待命中' : '没在运行', running: false }
}

/**
 * What there is to add when a row is opened; empty when its `line` has said it. Parts of one program can differ:
 * then the first that is not just an in-app part speaks, and says so.
 */
export function rowMore({ items }: AppGroup, line: string): string {
  const mixed = new Set(items.map((i) => i.note)).size > 1
  const { note, what } = (mixed && items.find((i) => i.scope !== 'embedded')) || items[0]
  // Not knowing a program is on its tag, and why one is better kept is on its line.
  const said = note === line || note === what || note === '暂无说明' || (items.some((i) => i.keep) && line.includes('建议保留') && note.endsWith('建议保留'))
  return [!said && note, mixed && '各组件状态不同'].filter(Boolean).join('。')
}
