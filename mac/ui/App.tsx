import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { authorize, onAccess } from './access'
import type { Past, Spot } from '../shared/grant'
import type { Api, CategoryId, CleanId, CleanItem, CleanOutcome, Disk } from '../shared/types'
import { BackgroundPage, type Load } from './BackgroundPage'
import type { Clean, Cleaned } from './CleanPage'
import { Nav, type PageId } from './Frame'
import { leader, settle, tickable } from './layout'
import { glide } from './motion'
import { LogPage, type Log } from './LogPage'
import { Sheet } from './Sheet'
import { sizeText } from './format'
import { spoken, SpacePage, type Commands, type Scan } from './SpacePage'

declare global {
  interface Window {
    isweep: Api
  }
}

/** The tabs, left to right. */
const PAGES: PageId[] = ['space', 'background', 'log']

/** What is ticked the first time a list is shown: only what grows back by itself. Never the Trash, a simulator or a file that is moved. */
const REGROWS: CleanId[] = ['devcache', 'browser', 'logs']

// Electron puts its own words in front of what the main process said.
const message = (e: unknown) => (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function App() {
  const [page, setPage] = useState<PageId>('space')
  const [disk, setDisk] = useState<Disk | null>(null)
  const [scan, setScan] = useState<Scan>({ step: 'idle' })
  const [load, setLoad] = useState<Load | null>(null)
  const [clean, setClean] = useState<Clean | null>(null)
  /** The clean that has just finished; it stays on the map until the disk is read again. */
  const [cleaned, setCleaned] = useState<Cleaned | null>(null)
  const [cleanError, setCleanError] = useState<string | null>(null)
  /** The category with a column of its own. Remembered, so the tiles are where they were the last time. */
  const [lead, setLead] = useState<CategoryId>(() => {
    const kept = localStorage.getItem('lead')
    return kept === 'apps' || kept === 'personal' || kept === 'cache' ? kept : 'dev'
  })
  const [log, setLog] = useState<Log | null>(null)
  /** Full Disk Access. False only when macOS refused; undefined until looked. */
  const [access, setAccess] = useState<boolean | null | undefined>(undefined)
  /** "Not now" is remembered; the space page still says what is missing. */
  const [skipped, setSkipped] = useState(() => localStorage.getItem('access-skipped') === 'yes')
  useEffect(() => {
    // An answer that never comes must not leave the window empty: then it is simply not known.
    const check = () => void window.isweep.fullDiskAccess().then(setAccess, () => setAccess(null))
    check()
    window.addEventListener('focus', check)
    const off = window.isweep.onAccessChanged(check)
    return () => {
      window.removeEventListener('focus', check)
      off()
    }
  }, [])
  // Having it again ends "not now": if it is ever lost, the reason is worth saying once more.
  useEffect(() => {
    if (access !== true) return
    localStorage.removeItem('access-skipped')
    setSkipped(false)
  }, [access])
  /** Why it is missing, as far as iSweep remembers; asked again each time it turns out to be missing. */
  const [past, setPast] = useState<Past | undefined>(undefined)
  useEffect(() => {
    if (access === false) void window.isweep.accessPast().then(setPast, () => setPast('never'))
  }, [access])
  /** Where iSweep.app is running from. Undefined until asked. */
  const [place, setPlace] = useState<Spot | undefined>(undefined)
  useEffect(() => void window.isweep.place().then(setPlace, () => setPlace('applications')), [])
  /** "Use it here" lasts for this run on a disk image, and is remembered anywhere else. */
  const [stay, setStay] = useState(false)
  const [settled, setSettled] = useState(() => localStorage.getItem('place-kept') === 'yes')
  const move = place === 'image' ? !stay : place === 'elsewhere' && access !== true && !settled && !stay
  const intro = !move && access === false && !skipped
  /** Read out by a screen reader: the numbers on screen change too often to be announced themselves. */
  const [said, setSaid] = useState('')
  const scanStep = useRef(scan.step)
  scanStep.current = scan.step
  /** When the figure of the category being read was last drawn. */
  const drawn = useRef(0)

  useEffect(() => {
    void window.isweep.disk().then(setDisk)
    const offProgress = window.isweep.onProgress((p) => {
      if (p.done && scanStep.current === 'running') setSaid(spoken(p))
      // The figure of the category being read is drawn once a second: several times a second it is a blur.
      // A category that starts (nothing read yet) or ends is drawn at once.
      const now = Date.now()
      if (!p.done && p.bytes > 0 && now - drawn.current < 1000) return
      drawn.current = p.done ? 0 : now
      setScan((s) => {
        if (s.step !== 'running') return s
        return p.done ? { ...s, done: [...s.done, p], now: undefined } : { ...s, now: p }
      })
    })
    return offProgress
  }, [])

  const reads = useRef(0)
  const reading = useRef<Promise<void>>(Promise.resolve())
  /** Resolves when the newest list is on screen: a read that was overtaken waits for the one that overtook it. */
  const reload = useCallback(() => {
    const no = ++reads.current
    // A list that is already up stays while it is read again: the page does not blink.
    setLoad((l) => (l?.step === 'done' ? l : { step: 'loading' }))
    reading.current = window.isweep.background().then(
      (list) => (no === reads.current ? setLoad({ step: 'done', list }) : reading.current),
      (e) => (no === reads.current ? setLoad({ step: 'failed', message: message(e) }) : reading.current),
    )
    return reading.current
  }, [])

  /** What was ticked, kept across rescans. Null until something has been shown. */
  const picks = useRef<CleanId[] | null>(null)
  const cleanScans = useRef(0)

  // The first list comes with what grows back by itself ticked; after that only what the person ticked.
  // Nothing is deleted before the list has been confirmed.
  const show = useCallback((items: CleanItem[]) => {
    const wanted = picks.current ?? REGROWS
    const picked = items.filter((i) => wanted.includes(i.id) && tickable(i)).map((i) => i.id)
    picks.current = picked
    setClean({ step: 'ready', items, picked, refreshing: false })
    return picked.length
  }, [])

  /** True while the clean page is asking for confirmation: its numbers must not change underneath. */
  const confirming = useRef(false)
  /** Access changed while that was so; the list is measured again afterwards. */
  const accessWaiting = useRef(false)

  const reloadClean = useCallback(() => {
    const no = ++cleanScans.current
    accessWaiting.current = false
    // What was there stays on screen while it is measured again.
    setClean((c) => (c?.step === 'ready' ? { ...c, refreshing: true } : { step: 'loading' }))
    window.isweep.cleanScan().then(
      (items) => no === cleanScans.current && show(items),
      (e) => no === cleanScans.current && setClean({ step: 'unlisted', message: message(e) }),
    )
  }, [show])

  /** Measures again right before asking, so the numbers confirmed are the numbers deleted. */
  const recheckClean = async () => {
    const no = ++cleanScans.current
    try {
      const items = await window.isweep.cleanScan()
      if (no !== cleanScans.current) return false
      return show(items) > 0
    } catch (e) {
      if (no === cleanScans.current) setClean({ step: 'unlisted', message: message(e) })
      // The error stays up; 重新查看 measures again.
      accessWaiting.current = false
      return false
    }
  }

  const current = useRef(page)
  current.current = page
  const cleanStep = useRef(clean?.step)
  cleanStep.current = clean?.step
  // Access granted in System Settings changes what can be read.
  useEffect(
    () =>
      window.isweep.onAccessChanged(() => {
        const then = onAccess(cleanStep.current, confirming.current)
        if (then === 'reload') reloadClean()
        else if (then === 'later') accessWaiting.current = true
      }),
    [reloadClean],
  )
  const afterConfirm = useCallback(() => {
    if (accessWaiting.current && cleanStep.current === 'ready') reloadClean()
  }, [reloadClean])
  const analyses = useRef(0)
  const previous = useRef<Extract<Scan, { step: 'done' }> | null>(null)
  const scanNow = useRef(scan)
  scanNow.current = scan
  const analyze = useCallback(() => {
    const no = ++analyses.current
    if (scanNow.current.step === 'done') previous.current = scanNow.current
    // What the last clean did was said over the old numbers; these will be new.
    setCleaned(null)
    setCleanError(null)
    drawn.current = 0
    setScan({ step: 'running', done: [], since: Date.now() })
    window.isweep.analyze().then(
      (result) => {
        if (no !== analyses.current) return
        // Stopped from somewhere else, by a clean for one.
        if (!result) return setScan({ step: 'idle' })
        previous.current = null
        setScan({ step: 'done', result })
        const biggest = leader(result.categories)
        setLead(biggest)
        localStorage.setItem('lead', biggest)
        setSaid(`分析完成，已使用 ${sizeText(result.total - result.free)}`)
        // The result shows what can be cleaned right beside what it found.
        reloadClean()
      },
      (e) => {
        if (no !== analyses.current) return
        const last = previous.current
        if (!last) return setScan({ step: 'failed', message: message(e) })
        setScan({ ...last, note: `重新分析没有完成：${message(e)}。下面是上一次的结果。` })
        reloadClean()
      },
    )
  }, [reloadClean])

  const cancelAnalysis = useCallback(() => {
    analyses.current++
    void window.isweep.cancelAnalysis()
    setScan(previous.current ?? { step: 'idle' })
    if (previous.current) reloadClean()
    setSaid('已取消分析')
  }, [reloadClean])

  const reloadLog = useCallback(
    () =>
      window.isweep.records().then(
        (entries) => setLog({ step: 'done', entries }),
        (e) => setLog({ step: 'failed', message: message(e) }),
      ),
    [],
  )

  // Read at once, not when the page is opened: the first page says how many there are.
  useEffect(() => {
    if (!load) void reload()
  }, [load, reload])
  useEffect(() => void reloadLog(), [reloadLog])

  // Files come and go, so what can be cleaned is measured again each time the page is returned to.
  useEffect(() => {
    if (page === 'space' && scanStep.current === 'done') reloadClean()
  }, [page, reloadClean])

  // The record is read each time it is opened: other pages add to it.
  useEffect(() => {
    if (page === 'log') void reloadLog()
  }, [page, reloadLog])

  // Both start from the list as it is now, not as it was drawn: a measurement may have come in since.
  const toggleClean = (id: CleanId) =>
    setClean((c) => {
      if (c?.step !== 'ready') return c
      const picked = c.picked.includes(id) ? c.picked.filter((p) => p !== id) : [...c.picked, id]
      picks.current = picked
      return { ...c, picked }
    })

  const pickAll = useCallback(
    () =>
      setClean((c) => {
        // Not while the list is measured again: it still holds what was just cleaned.
        if (c?.step !== 'ready' || c.refreshing) return c
        const picked = c.items.filter(tickable).map((i) => i.id)
        picks.current = picked
        return { ...c, picked }
      }),
    [],
  )

  /** A clean is under way. A second press of the same button is not a second clean. */
  const cleaning = useRef(false)

  const startClean = async () => {
    if (clean?.step !== 'ready' || cleaning.current) return
    cleaning.current = true
    // A measurement still under way must not put the list back over the clean.
    cleanScans.current++
    const { items, picked } = clean
    let done: CleanOutcome[] = []
    setClean({ step: 'working', items, picked })
    setCleaned(null)
    setCleanError(null)
    let free: number | undefined
    let failed = false
    try {
      const before = await window.isweep.disk()
      const { outcomes, recorded } = await window.isweep.clean(picked)
      const after = await window.isweep.disk()
      setDisk(after)
      free = after.free
      done = outcomes
      setCleaned({ outcomes, recorded, before, after })
      setSaid(`清理完成，删掉了 ${sizeText(outcomes.reduce((n, o) => n + o.freed, 0))}`)
    } catch (e) {
      failed = true
      setCleanError(message(e))
    }
    // Ticked for that clean, not for the next one, whether it went through or broke off half way.
    picks.current = []
    // Even a failed clean may have changed something. An analysis still running is dropped, here and in the main
    // process: a clean that was refused before it began does not stop it there.
    analyses.current++
    void window.isweep.cancelAnalysis()
    // The map stays, so more can be cleaned without reading the whole disk again. What was deleted is taken out of it;
    // after a clean that broke off nobody knows how much that was, and the map says that it is from before.
    setScan((s) => (s.step === 'done' ? { step: 'done', result: { ...settle(s.result, done), free: free ?? s.result.free }, note: failed ? '下面各类的大小是清理前读的。想看最新的，点“重新分析”。' : undefined } : { step: 'idle' }))
    previous.current = null
    setLoad(null)
    // What was listed stays in place while it is measured again, less what has just been deleted.
    const left = items.map((i) => ({ ...i, bytes: Math.max(0, i.bytes - (done.find((o) => o.id === i.id)?.freed ?? 0)) }))
    setClean({ step: 'ready', items: left, picked: [], refreshing: true })
    cleaning.current = false
    reloadClean()
    void reloadLog()
  }

  /** The last clean that deleted something; the page says so when there is nothing to clean. */
  const lastClean = useMemo(() => {
    let last: { at: number; freed: number } | undefined
    for (const e of log?.step === 'done' ? log.entries : []) {
      if (e.kind !== 'clean' || e.unfinished) continue
      const freed = e.outcomes.reduce((n, o) => n + o.freed, 0)
      if (freed > 0 && (!last || e.at > last.at)) last = { at: e.at, freed }
    }
    return last
  }, [log])

  /** While a clean runs nothing else may start, not even a look at another page. */
  const go = useCallback((to: PageId) => {
    if (cleanStep.current === 'working' || to === current.current) return
    glide(PAGES.indexOf(to) > PAGES.indexOf(current.current) ? 'on' : 'back', true, () => cleanStep.current !== 'working' && setPage(to))
  }, [])
  /** What the page that is up does for the menu bar. */
  const commands = useRef<Commands>({})
  useEffect(
    () =>
      window.isweep.onMenu((command) => {
        // Not under a question, and not during a clean.
        if (document.getElementById('root')!.inert || cleanStep.current === 'working') return
        if (command === 'space' || command === 'background' || command === 'log') return go(command)
        if (command === 'analyze') {
          setPage('space')
          if (scanStep.current !== 'running') analyze()
        } else if (current.current !== 'space') return
        else if (command === 'cancel') scanStep.current === 'running' && cancelAnalysis()
        // The page answers for the rest: only it knows whether what the command is about is on screen.
        else commands.current[command]?.()
      }),
    [analyze, cancelAnalysis, go],
  )

  // Until macOS has said whether the disk can be read, nothing is drawn: the page would only flash before the question.
  if (access === undefined || place === undefined || (access === false && past === undefined))
    return (
      <div className="frame">
        <header className="tb" />
      </div>
    )

  return (
    <Nav.Provider value={{ page, go, locked: clean?.step === 'working' }}>
      {page === 'space' && (
        <SpacePage
          noAccess={access === false}
          disk={disk}
          scan={scan}
          clean={clean}
          cleaned={cleaned}
          cleanError={cleanError}
          dismissError={() => setCleanError(null)}
          lead={lead}
          lastClean={lastClean}
          analyze={analyze}
          cancel={cancelAnalysis}
          reset={() => setScan({ step: 'idle' })}
          openAccess={openAccess}
          toggle={toggleClean}
          pickAll={pickAll}
          recheck={recheckClean}
          start={() => void startClean()}
          reloadClean={reloadClean}
          openRecords={() => go('log')}
          confirming={confirming}
          afterConfirm={afterConfirm}
          commands={commands}
        />
      )}
      {page === 'background' && (
        <BackgroundPage
          load={load ?? { step: 'loading' }}
          reload={reload}
          entries={log?.step === 'done' ? log.entries : []}
          close={async (ids) => {
            const changes = await window.isweep.close(ids)
            // The switch that was turned off is turned on again from the entry just written.
            await reloadLog()
            return changes
          }}
          restore={async (id) => {
            const change = await window.isweep.restore(id)
            await reloadLog()
            return change
          }}
          openRecords={() => go('log')}
          openClean={() => {
            setPage('space')
            // Without a result there is nothing to tick yet: go and read the disk.
            if (scan.step === 'idle' || scan.step === 'failed') analyze()
          }}
        />
      )}
      {page === 'log' && (
        <LogPage
          log={log ?? { step: 'loading' }}
          reload={reloadLog}
          restore={async (id) => {
            const change = await window.isweep.restore(id)
            setLoad(null)
            return change
          }}
        />
      )}
      {/* Both are asked over the first page, not instead of it: what iSweep is can be seen behind the question. */}
      {move && <Move image={place === 'image'} stay={keep} />}
      {intro && <Ask past={past ?? 'never'} start={openAccess} skip={skip} />}
      {/* Outside the app's own root: that goes deaf to screen readers whenever a sheet is up. */}
      {createPortal(<div className="sr" role="status">{said}</div>, document.body)}
    </Nav.Provider>
  )

  function openAccess() {
    void authorize()
  }
  function keep() {
    if (place === 'elsewhere') {
      localStorage.setItem('place-kept', 'yes')
      setSettled(true)
    }
    setStay(true)
  }
  function skip() {
    localStorage.setItem('access-skipped', 'yes')
    setSkipped(true)
  }
}

/** Asked once while the permission is missing: what it is for, and the way to it. "Not now" is remembered. */
function Ask({ past, start, skip }: { past: Past; start: () => void; skip: () => void }) {
  const first = past === 'never'
  return (
    <Sheet
      alert
      title={first ? '读废纸篓需要你同意' : '更新后需要重新授权'}
      note={
        first
          ? '打开“完全磁盘访问权限”后，iSweep 才看得到废纸篓有多大。只读大小，不联网。'
          : `${past === 'maybe' ? '如果以前给过权限：' : ''}macOS 把新版本当成了另一个应用。iSweep 会清掉旧的那条授权，再一步步带你加回来。`
      }
      onClose={skip}
      actions={
        <>
          <button type="button" className="gb plain" onClick={skip}>以后再说</button>
          {/* It opens another app, so its name ends in an ellipsis. */}
          <button type="button" className="gb pri" autoFocus onClick={start}>{first ? '打开系统设置…' : '重新授权…'}</button>
        </>
      }
    />
  )
}

/** Asked before anything else while iSweep runs from somewhere it should not stay. */
function Move({ image, stay }: { image: boolean; stay: () => void }) {
  const [moving, setMoving] = useState(false)
  const [failed, setFailed] = useState(false)
  // A second press while the first is still copying would start a second copy.
  const going = useRef(false)
  const go = () => {
    if (going.current) return
    going.current = true
    setMoving(true)
    setFailed(false)
    // When it works iSweep is quit and started from Applications, so only a failure comes back here.
    void window.isweep
      .moveToApplications()
      .catch(() => false)
      .then((ok) => {
        going.current = false
        setMoving(false)
        setFailed(!ok)
      })
  }
  return (
    <Sheet
      alert
      title="先把 iSweep 移到“应用程序”"
      note={
        failed ? (
          <span role="alert">没有移成。请自己把 iSweep 拖到“应用程序”里，再从那里打开。</span>
        ) : image ? (
          <>现在是从安装盘里直接打开的。<br />推出安装盘后就打不开了。</>
        ) : (
          <>它现在不在“应用程序”里。<br />放进去以后，授权时更容易找到它。</>
        )
      }
      onClose={stay}
      actions={
        <>
          <button type="button" className="gb plain" onClick={stay}>不移动</button>
          <button type="button" className="gb pri" autoFocus aria-disabled={moving || undefined} onClick={go}>{moving ? '正在移动…' : '移过去'}</button>
        </>
      }
    />
  )
}
