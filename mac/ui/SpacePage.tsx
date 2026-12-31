import { useEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react'
import type { CategoryId, CleanId, Disk, ScanProgress, SpaceResult } from '../shared/types'
import { Result, type Clean, type Cleaned } from './CleanPage'
import { handOver, once } from './focus'
import { dayText, size, sizeText } from './format'
import { Frame } from './Frame'
import { tickable } from './layout'
import { ICON, META } from './meta'
import { Amount, Call, Mark, Row, Say } from './Rows'
import { Size } from './Size'
import type { Drill } from './trail'

export type Scan =
  | { step: 'idle' }
  | { step: 'running'; done: ScanProgress[]; /** The category being read. */ now?: ScanProgress; since: number; /** Begun by itself after a clean: the page that is up stays. */ quiet?: boolean }
  | { step: 'done'; result: SpaceResult; /** Why these numbers may not be the latest. */ note?: string }
  | { step: 'failed'; message: string; /** What had been read by then. */ done: ScanProgress[] }

/** The order the engine reads the categories in. */
export const ORDER: CategoryId[] = ['dev', 'personal', 'apps', 'cache', 'trash']

/** What a screen reader is told when a category is finished. */
export function spoken(p: ScanProgress) {
  const title = META[p.id].title
  if (p.state === 'denied') return `${title}没有权限`
  if (p.state === 'absent') return `${title}没有内容`
  if (p.state === 'timeout') return `${title}没有扫完，已扫描 ${sizeText(p.bytes)}`
  return `${title}扫描完成，${sizeText(p.bytes)}${p.state === 'partial' ? '，部分没有权限' : ''}`
}

/** What the menu bar can ask of the page that is up. */
export interface Commands {
  clean?: () => void
  pickAll?: () => void
}

export interface SpaceProps {
  disk: Disk | null
  scan: Scan
  clean: Clean | null
  /** The clean that has just finished, until it has been looked at. */
  cleaned: Cleaned | null
  /** Why the last clean did not go through. */
  cleanError: string | null
  dismissError: () => void
  /** The biggest category, as of the last analysis: it decides how the disk is divided. */
  lead: CategoryId
  /** The last clean that deleted something. */
  lastClean?: { at: number; freed: number }
  analyze: () => void
  /** Stops the analysis. `leave`: from its own page, so with nothing to show for it back to the first page. */
  cancel: (leave?: boolean) => void
  /** What is opened, how to open something, and how to leave it. */
  drill?: Drill
  open: (id: Drill) => void
  back: () => void
  /** Done with what the last clean came to: to the first page, or on to what is left. */
  finish: (to: 'home' | 'list') => void
  openAccess: () => void
  /** macOS has refused Full Disk Access. */
  noAccess: boolean
  /** macOS may ask about single folders while the disk is read. */
  prompts: boolean
  toggle: (id: CleanId) => void
  /** Ticks, or leaves out, some folders of one thing. */
  toggleFolders: (id: CleanId, keys: string[]) => void
  pickAll: () => void
  /** Measures again; resolves true when fresh numbers are on screen and something is still ticked. */
  recheck: () => Promise<boolean>
  start: () => void
  reloadClean: () => void
  openRecords: () => void
  /** Kept true while a question about deleting is on screen. */
  confirming: MutableRefObject<boolean>
  /** Called when such a question is turned down, or never came up. */
  afterConfirm: () => void
  commands: MutableRefObject<Commands>
}

/** There is something in the list to tick. */
export const offers = (clean: Clean | null) => clean?.step === 'ready' && clean.items.some(tickable)

/** At least this long the first page of an analysis stays: a list that is there at once would make it flicker. */
const SETTLE = 900

/** 空间: find out what takes up the disk, choose what to delete, see what came of it. */
export function SpacePage(props: SpaceProps) {
  const { scan, clean, cleaned, disk, drill } = props
  const running = scan.step === 'running'
  const since = running && !scan.quiet ? scan.since : 0
  const [fresh, setFresh] = useState(() => Date.now() - since < SETTLE)
  useEffect(() => {
    const left = since + SETTLE - Date.now()
    setFresh(left > 0)
    if (left <= 0) return
    const timer = setTimeout(() => setFresh(false), left)
    return () => clearTimeout(timer)
  }, [since])
  // The button that had the keyboard goes away when the analysis starts or ends; hand the keyboard to what replaces it.
  const was = useRef(running)
  useEffect(() => {
    if (was.current !== running && document.activeElement === document.body) document.querySelector<HTMLElement>('.pane [data-first]')?.focus()
    was.current = running
  }, [running])
  // A clean, and what it came to, come before everything else.
  const about = clean?.step === 'working' || !!cleaned
  if (!about && !drill) return <Start {...props} scan={scan} />
  // How much is free is newer than the rest.
  if (scan.step === 'done') return <Result {...props} result={{ ...scan.result, ...disk }} note={scan.note} />
  // The list is there before all of the disk has been read, and stays when that is stopped.
  if (about || (!(running && fresh) && (clean?.step === 'ready' || clean?.step === 'unlisted'))) {
    const read = scan.step === 'running' ? scan.done.map((p) => ({ id: p.id, bytes: p.bytes, state: p.state ?? 'ok', parts: p.parts ?? [] })) : []
    const note = scan.step === 'failed' ? `硬盘占用没有扫完：${scan.message}` : undefined
    return <Result {...props} result={{ ...(disk ?? { total: 0, free: 0 }), categories: read, other: 0, overlap: false }} note={note} part={scan.step === 'running' ? { doing: doing(scan), asks: props.prompts && !scan.done.some((p) => p.id === 'personal') } : 'none'} progress={scan.step === 'running' && <Progress scan={scan} />} />
  }
  if (scan.step === 'running') return <Reading {...props} scan={scan} />
  return <Start {...props} scan={scan} />
}

/** Which category is being read. None once all of them have been. */
const current = (scan: Extract<Scan, { step: 'running' }>) => (scan.done.length >= ORDER.length ? undefined : (scan.now?.id ?? ORDER[scan.done.length]))
const doing = (scan: Extract<Scan, { step: 'running' }>) => {
  const id = current(scan)
  return id ? `正在扫描${META[id].title}（${scan.done.length + 1}/${ORDER.length}）` : '正在整理结果'
}

const no = (text: string) => <span className="sz no">{text}</span>

/** A finished category: what it came to, or why there is no figure. */
const Came = ({ p, mark, end }: { p: ScanProgress; mark?: boolean; end?: ReactNode }) => (
  <Row
    icon={p.state === 'denied' ? 'lock' : ICON[p.id]}
    title={META[p.id].title}
    line={p.state === 'denied' ? '没有权限' : p.state === 'absent' ? '没有内容' : p.state === 'timeout' ? '没有扫完，实际更大' : p.state === 'partial' ? '部分没有权限，实际更大' : META[p.id].line}
    look={p.state === 'denied' ? 'off' : ''}
    right={<>{p.state === 'denied' ? (end ?? no('–')) : <Amount {...size(p.bytes)} />}{mark && p.state !== 'denied' && <Mark state="done" />}</>}
  />
)

/** The first page: the one thing to do, and what it will read. One comes back here after a clean, and an analysis that failed ends here. */
function Start({ disk, scan, clean, analyze, open, lastClean, openAccess, noAccess, cleanError, dismissError }: SpaceProps) {
  /** What can be cleaned may be known all the same; then that is what counts, and the list says what is missing. */
  const failed = scan.step === 'failed' && !offers(clean)
  const running = scan.step === 'running'
  /** There is a list to go back to. */
  const listed = scan.step === 'done' || offers(clean)
  const done = failed ? scan.done : []
  const allow = <button type="button" className="btn sm" onClick={openAccess}>授权…</button>
  return (
    <Frame
      view={failed ? 'failed' : 'home'}
      title={failed ? <span role="alert">扫描没有完成</span> : '清理这台 Mac'}
      line={failed ? scan.message : lastClean ? `上次清理：${dayText(lastClean.at)}，腾出 ${sizeText(lastClean.freed)}。` : '扫描后，由你选择删除哪些内容。'}
      picture={{ alt: failed ? 0.05 : 0, fog: true }}
      now={
        failed
          ? { icon: 'warn', text: '没有扫完', cap: '已扫描', fig: { bytes: done.reduce((n, p) => n + p.bytes, 0) }, line: '实际占用更大' }
          : { icon: 'disk', text: '这台 Mac', cap: '硬盘还剩', fig: disk && { bytes: disk.free }, line: disk ? `共 ${sizeText(disk.total)}，已用 ${sizeText(disk.total - disk.free)}` : '正在读取' }
      }
      foot={
        <>
          <Say icon={failed ? 'info' : 'shield'}>{failed ? '文件没有变动' : '扫描不会删除文件'}</Say>
          {running ? (
            <button type="button" className="btn pri big" data-first onClick={() => open('list')}>{offers(clean) ? '查看清单' : '查看扫描进度'}</button>
          ) : (
            <div className={listed && !failed ? 'two' : undefined}>
              {listed && !failed && <button type="button" className="btn big" onClick={() => open('list')}>上次的结果</button>}
              <button type="button" className="btn pri big" data-first onKeyDown={once} onClick={analyze}>{failed ? '重试' : '开始扫描'}</button>
            </div>
          )}
        </>
      }
    >
      {/* Only from a clean that a window before this one began; otherwise the list says it. */}
      {cleanError && (
        <Call role="alert" action={<button type="button" className="btn sm" onClick={(e) => (void handOver(e.currentTarget), dismissError())}>好</button>}>
          <b>清理没有完成。</b>
          {cleanError}
        </Call>
      )}
      <div className="list">
        {ORDER.map((id) => {
          const read = done.find((p) => p.id === id)
          if (read) return <Came key={id} p={read} />
          if (failed) return <Row key={id} icon={ICON[id]} title={META[id].title} line={META[id].line} look="off" right={no('未扫描')} />
          if (id === 'trash' && noAccess) return <Row key={id} icon="lock" title={META.trash.title} line="没有权限" look="off" right={allow} />
          return <Row key={id} icon={ICON[id]} title={META[id].title} line={META[id].line} />
        })}
      </div>
    </Frame>
  )
}

/** The categories, each with its figure as soon as it has been read. */
function Progress({ scan }: { scan: Extract<Scan, { step: 'running' }> }) {
  const now = current(scan)
  return (
    <div className="list">
      {ORDER.map((id) => {
        const done = scan.done.find((p) => p.id === id)
        if (done) return <Came key={id} p={done} mark />
        if (id !== now) return <Row key={id} icon={ICON[id]} title={META[id].title} line={META[id].line} look="off" right={<>{no('等待')}<Mark state="wait" /></>} />
        return <Row key={id} icon={ICON[id]} title={META[id].title} line={scan.now?.part ? `正在扫描 ${scan.now.part}` : META[id].line} right={<>{scan.now?.bytes ? <span className="sz"><Size bytes={scan.now.bytes} split /></span> : no('扫描中')}<Mark state="now" /></>} />
      })}
    </div>
  )
}

/** The analysis while it runs: a line gets its figure as each category is read, and the balloon leaves the ground. */
function Reading({ scan, cancel, prompts }: SpaceProps & { scan: Extract<Scan, { step: 'running' }> }) {
  const elapsed = () => Math.floor((Date.now() - scan.since) / 1000)
  // Counted from when the analysis began, also after a visit to another page.
  const [seconds, setSeconds] = useState(elapsed)
  useEffect(() => {
    setSeconds(elapsed())
    const timer = setInterval(() => setSeconds(elapsed()), 1000)
    return () => clearInterval(timer)
  }, [scan.since])
  const read = scan.done.length
  /** All of it is read; the figures are being put together. */
  const all = read >= ORDER.length
  const id = current(scan)
  const sofar = scan.done.reduce((n, p) => n + p.bytes, 0) + (scan.now?.bytes ?? 0)
  return (
    <Frame
      view="running"
      title={id ? `正在扫描${META[id].title}` : '正在整理结果'}
      line={prompts ? 'macOS 询问能否访问文件夹时，请点“允许”。' : '扫描不会删除文件。'}
      picture={{ alt: read * 0.07, fog: read < 3 }}
      now={{ icon: 'spin', text: '正在扫描', cap: '已扫描', fig: { bytes: sofar }, line: all ? `共 ${ORDER.length} 类` : `第 ${read + 1} 类，共 ${ORDER.length} 类` }}
      foot={
        <>
          <Say icon="info">{seconds >= 20 ? `已用 ${seconds} 秒，文件较多时需要更久` : '切换到其他页面，扫描会继续'}</Say>
          <div className="prog" role="progressbar" aria-label="扫描进度" aria-valuemin={0} aria-valuemax={ORDER.length} aria-valuenow={read}>
            <i style={{ width: `${Math.min(1, (read + 0.4) / ORDER.length) * 100}%` }} />
          </div>
          {/* It lies where 开始扫描 was: the second click of a double click is not meant for it. */}
          <button type="button" className="btn big" data-first onKeyDown={once} onClick={() => Date.now() - scan.since > 500 && cancel(true)}>取消</button>
        </>
      }
    >
      <Progress scan={scan} />
    </Frame>
  )
}
