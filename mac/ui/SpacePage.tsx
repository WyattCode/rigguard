import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { CategoryId, CleanId, Disk, ScanProgress, SpaceResult } from '../shared/types'
import { Result, type Clean, type Cleaned } from './CleanPage'
import { Dial } from './Dial'
import { once } from './focus'
import { size, sizeText } from './format'
import { Frame } from './Frame'
import { META } from './meta'
import { Amount, Group, Mark, Row, Tile } from './Rows'

export type Scan =
  | { step: 'idle' }
  | { step: 'running'; done: ScanProgress[]; /** The category being read. */ now?: ScanProgress; since: number }
  | { step: 'done'; result: SpaceResult; /** Why these numbers may not be the latest. */ note?: string }
  | { step: 'failed'; message: string }

/** The order the engine reads the categories in. */
export const ORDER: CategoryId[] = ['dev', 'apps', 'personal', 'cache', 'trash']

/** What a screen reader is told when a category is finished. */
export function spoken(p: ScanProgress) {
  const title = META[p.id].title
  if (p.state === 'denied') return `${title}没有权限读取`
  if (p.state === 'absent') return `${title}没有发现`
  if (p.state === 'timeout') return `${title}没读完，已读到 ${sizeText(p.bytes)}`
  return `${title}读完了，${sizeText(p.bytes)}${p.state === 'partial' ? '，部分没有权限' : ''}`
}

/** What the menu bar can ask of the page that is up. */
export interface Commands {
  clean?: () => void
  pickAll?: () => void
  back?: () => void
}

export interface SpaceProps {
  disk: Disk | null
  scan: Scan
  clean: Clean | null
  /** The clean that has just finished, until the disk is read again. */
  cleaned: Cleaned | null
  /** Why the last clean did not go through. */
  cleanError: string | null
  dismissError: () => void
  /** The category the ring names. */
  lead: CategoryId
  /** The last clean that deleted something. */
  lastClean?: { at: number; freed: number }
  analyze: () => void
  cancel: () => void
  /** Leaves an analysis that failed. */
  reset: () => void
  openAccess: () => void
  /** macOS has refused Full Disk Access. */
  noAccess: boolean
  toggle: (id: CleanId) => void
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

/** 空间清理: find out what takes up the disk, choose what to delete, see what came of it. All beside one ring. */
export function SpacePage(props: SpaceProps) {
  const { scan } = props
  const running = scan.step === 'running'
  // The button that had the keyboard goes away when the analysis starts or ends; hand the keyboard to what replaces it.
  const was = useRef(running)
  useEffect(() => {
    if (was.current !== running && document.activeElement === document.body) document.querySelector<HTMLElement>('.frame [data-first]')?.focus()
    was.current = running
  }, [running])
  if (scan.step === 'done') return <Result {...props} result={scan.result} note={scan.note} />
  if (scan.step === 'running') return <Reading {...props} scan={scan} />
  return <Start {...props} failed={scan.step === 'failed' ? scan.message : undefined} />
}

/** The ring before anything is known about what is on the disk: how much is used, and nothing else. */
function Used({ disk }: { disk: Disk | null }) {
  const used = disk ? disk.total - disk.free : 0
  return (
    <div className="pic">
      <Dial
        total={disk?.total ?? 0}
        arcs={[{ tone: 'rest', bytes: used }]}
        cap="已用"
        bytes={used}
        none={!disk}
        note={disk ? `共 ${sizeText(disk.total)}` : undefined}
        keys={disk ? [{ tone: 'rest', name: '已用', text: sizeText(used) }, { tone: 'track', name: '可用', text: sizeText(disk.free) }] : []}
      />
    </div>
  )
}

/** Before the first analysis, and after one that failed: the one thing to do, and what it will read. */
function Start({ disk, analyze, reset, openAccess, noAccess, failed }: SpaceProps & { failed?: string }) {
  return (
    <Frame title="空间清理" tools={failed !== undefined && <button type="button" className="gb" onClick={reset}>返回</button>}>
      <Used disk={disk} />
      <div className="col">
        {failed !== undefined ? (
          <div className="head" role="alert">
            <h2>这次没读完</h2>
            <p>{failed}</p>
            <p>没有改动任何文件。</p>
          </div>
        ) : (
          <div className="head">
            <h2>看看什么占了空间</h2>
            <p>大约一两分钟。只读取大小，不改动任何文件，不联网。</p>
          </div>
        )}
        <div className="act">
          <button type="button" className="gb pri lg" data-first onKeyDown={once} onClick={analyze}>{failed !== undefined ? '再读一次' : '开始分析'}</button>
        </div>
        <Group title="会读这 5 类">
          {ORDER.map((id) =>
            id === 'trash' && noAccess ? (
              <Row key={id} slim lead={<Tile icon="lock" />} title="废纸篓" right={<button type="button" className="gb plain sm" onClick={openAccess}>授权…</button>} />
            ) : (
              <Row key={id} slim lead={<Tile icon={id} />} title={META[id].title} right={<span className="sz mut">{META[id].line}</span>} />
            ),
          )}
        </Group>
      </div>
    </Frame>
  )
}

/** The analysis while it runs: the ring fills as each category is read, so the page never looks frozen. */
function Reading({ disk, scan, cancel, lead }: SpaceProps & { scan: Extract<Scan, { step: 'running' }> }) {
  const elapsed = () => Math.floor((Date.now() - scan.since) / 1000)
  // Counted from when the analysis began, also after a visit to another page.
  const [seconds, setSeconds] = useState(elapsed)
  useEffect(() => {
    setSeconds(elapsed())
    const timer = setInterval(() => setSeconds(elapsed()), 1000)
    return () => clearInterval(timer)
  }, [scan.since])
  const current = scan.now?.id ?? ORDER[Math.min(scan.done.length, ORDER.length - 1)]
  const read = (id: CategoryId) => scan.done.find((p) => p.id === id)?.bytes ?? (scan.now?.id === id ? scan.now.bytes : 0)
  const sofar = ORDER.reduce((n, id) => n + read(id), 0)
  const step = Math.min(ORDER.length, scan.done.length + 1)
  const amount = (bytes: number) => <Amount {...size(bytes)} />

  return (
    <Frame title="空间清理" tools={<button type="button" className="gb" data-first onKeyDown={once} onClick={cancel}>取消</button>}>
      <div className="pic">
        {/* Not a live region: the numbers change too often. What finishes is announced from App. */}
        <Dial
          busy
          total={disk?.total ?? 0}
          arcs={[{ tone: 'lead', bytes: read(lead) }, { tone: 'rest', bytes: sofar - read(lead) }]}
          cap="已经读到"
          bytes={sofar}
          note={`第 ${step} 类，共 ${ORDER.length} 类`}
          keys={[
            { tone: 'lead', name: META[lead].title, text: read(lead) > 0 ? sizeText(read(lead)) : '—' },
            { tone: 'rest', name: '其余几类', text: sofar - read(lead) > 0 ? sizeText(sofar - read(lead)) : '—' },
          ]}
        />
      </div>
      <div className="col">
        <div className="head">
          <h2>正在读取{META[current].title}</h2>
          <p>只读取大小，不改动任何文件。已经 {seconds} 秒{seconds >= 8 && '，文件多的类别要一两分钟'}。</p>
          <div className="pbar" role="progressbar" aria-label="分析进度" aria-valuemin={0} aria-valuemax={ORDER.length} aria-valuenow={scan.done.length}>
            <i style={{ width: `${((scan.done.length + 0.5) / ORDER.length) * 100}%` }} />
          </div>
          <p className="cap">{scan.now?.part ? `正在读：${scan.now.part}` : 'macOS 可能会问是否允许读取桌面、文稿和下载。'}</p>
        </div>
        <div className="list">
          {ORDER.map((id) => {
            const done = scan.done.find((p) => p.id === id)
            const text = (words: string) => <span className="sz mut">{words}</span>
            if (done) return <Row key={id} slim lead={<Mark state={done.state === 'timeout' ? 'warn' : 'done'} />} title={META[id].title} right={done.state === 'absent' ? text('没有发现') : done.state === 'denied' ? text('没有权限') : amount(done.bytes)} />
            if (id === current) return <Row key={id} slim lead={<Mark state="now" />} title={META[id].title} right={amount(scan.now?.bytes ?? 0)} />
            return <Row key={id} slim faint lead={<Mark state="wait" />} title={META[id].title} right={text('等待')} />
          })}
        </div>
      </div>
    </Frame>
  )
}
