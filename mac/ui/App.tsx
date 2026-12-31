import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { authorize, onAccess } from './access'
import type { Past, Spot } from '../shared/grant'
import type { Api, CategoryId, CleanId, CleanItem, CleanOutcome, CleanResult, Disk } from '../shared/types'
import { BackgroundPage, type Load } from './BackgroundPage'
import type { Clean, Cleaned } from './CleanPage'
import { Nav, PAGES, Sky } from './Frame'
import { groupItems, startsUp } from './group'
import { leader, newcomers, programs, settle, settlePicks, tickable, turnFolders } from './layout'
import { glide } from './motion'
import { LogPage, type Log } from './LogPage'
import { Sheet } from './Sheet'
import { reason, sizeText } from './format'
import { Scene } from './Scene'
import { spoken, SpacePage, type Commands, type Scan } from './SpacePage'
import { canStep, closeCategories, closeList, here, HOME, LIST, START, step, tab, visit, type PageId, type Trail } from './trail'

declare global {
  interface Window {
    isweep: Api
  }
}

/** What is ticked the first time a list is shown: only what grows back by itself. Never the Trash, a simulator or a file that is moved. */
const REGROWS: CleanId[] = ['devcache', 'browser', 'logs']

export function App() {
  const [trail, setTrail] = useState(START)
  const { page, drill } = here(trail)
  /** Already the next one when a press comes before the last one is drawn. */
  const trailNow = useRef(trail)
  const [disk, setDisk] = useState<Disk | null>(null)
  const [scan, setScan] = useState<Scan>({ step: 'idle' })
  const [load, setLoad] = useState<Load | null>(null)
  const [clean, setClean] = useState<Clean | null>(null)
  /** The clean that has just finished; it stays on the page until it has been looked at. */
  const [cleaned, setCleaned] = useState<Cleaned | null>(null)
  const [cleanError, setCleanError] = useState<string | null>(null)
  /** The biggest category. Kept through a clean, so the disk is not divided differently after it. */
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
  const misplaced = place === 'image' ? !stay : place === 'elsewhere' && access !== true && !settled && !stay
  const intro = !misplaced && access === false && !skipped
  /** Read out by a screen reader: the numbers on screen change too often to be announced themselves. */
  const [said, setSaid] = useState('')
  const scanStep = useRef(scan.step)
  scanStep.current = scan.step
  /** When the figure of the category being read was last drawn. */
  const drawn = useRef(0)

  /** How much is free changes behind the window's back, so it is asked for again whenever it is about to be seen. */
  const askDisk = useCallback(() => void window.isweep.disk().then(setDisk, () => {}), [])
  useEffect(() => {
    if (page === 'space') askDisk()
  }, [page, drill, askDisk])

  useEffect(() => {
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
      (e) => (no === reads.current ? setLoad({ step: 'failed', message: reason(e) }) : reading.current),
    )
    return reading.current
  }, [])

  /** What was ticked, kept across rescans. Null until something has been shown. */
  const picks = useRef<CleanId[] | null>(null)
  /** The programs that were left out, also of things that are not listed at the moment: one that comes back is still left out. */
  const skips = useRef<string[]>([])
  const cleanScans = useRef(0)
  /** When what can be cleaned was last measured. */
  const measured = useRef(0)

  // The first list comes with what grows back by itself ticked; after that only what the person ticked.
  // Nothing is deleted before the list has been confirmed.
  const cleanNow = useRef(clean)
  cleanNow.current = clean
  /** The list that was last shown, also while there is none on screen. */
  const seen = useRef<CleanItem[]>([])
  const show = useCallback((items: CleanItem[]) => {
    const wanted = picks.current ?? REGROWS
    skips.current = [...skips.current, ...newcomers(items, seen.current, skips.current)]
    seen.current = items
    const { picked, skip } = settlePicks(items, wanted, skips.current)
    picks.current = picked
    measured.current = Date.now()
    setClean({ step: 'ready', items, picked, skip, refreshing: false })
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
      (e) => no === cleanScans.current && setClean({ step: 'unlisted', message: reason(e) }),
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
      if (no === cleanScans.current) setClean({ step: 'unlisted', message: reason(e) })
      // The error stays up; 重新查看 measures again.
      accessWaiting.current = false
      return false
    }
  }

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
  /** Reads all of the disk. `quiet`: whatever page is up stays. */
  const readDisk = useCallback((quiet = false) => {
    const no = ++analyses.current
    drawn.current = 0
    setScan({ step: 'running', done: [], since: Date.now(), quiet })
    window.isweep.analyze().then(
      (result) => {
        if (no !== analyses.current) return
        // Stopped from somewhere else, by a clean for one.
        if (!result) return setScan({ step: 'idle' })
        previous.current = null
        setScan({ step: 'done', result })
        setDisk({ total: result.total, free: result.free })
        const biggest = leader(result.categories)
        setLead(biggest)
        localStorage.setItem('lead', biggest)
        setSaid(`扫描完成，已使用 ${sizeText(result.total - result.free)}`)
        // The list is up already. After a long analysis it is measured again, but never under a question about it.
        if (cleanStep.current === 'loading' || Date.now() - measured.current < 60_000) return
        if (confirming.current) accessWaiting.current = true
        else reloadClean()
      },
      (e) => {
        if (no !== analyses.current) return
        const last = previous.current
        if (!last) return setScan((s) => ({ step: 'failed', message: reason(e), done: s.step === 'running' ? s.done : [] }))
        setScan({ ...last, note: `重新扫描没有完成：${reason(e)}下面是上一次的结果。` })
      },
    )
  }, [reloadClean])

  const analyze = useCallback(() => {
    if (scanNow.current.step === 'done') previous.current = scanNow.current
    // What the last clean did was said over the old numbers; these will be new.
    setCleaned(null)
    setCleanError(null)
    setTrail((trailNow.current = visit(closeCategories(trailNow.current), LIST)))
    // What can be cleaned is measured at the same time. That takes a moment, all of the disk takes many: the list is up and can be used long before.
    setClean(null)
    askDisk()
    readDisk()
    reloadClean()
  }, [askDisk, readDisk, reloadClean])

  const cancelAnalysis = useCallback((leave = false) => {
    analyses.current++
    void window.isweep.cancelAnalysis()
    setScan(previous.current ?? { step: 'idle' })
    // Back to the first page with nothing to show for it, or before the list was on screen.
    if (!previous.current && (leave || cleanStep.current !== 'ready')) {
      cleanScans.current++
      setClean(null)
      setTrail((trailNow.current = closeList(trailNow.current)))
    }
    setSaid('已取消扫描')
  }, [])

  const reloadLog = useCallback(
    () =>
      window.isweep.records().then(
        (entries) => setLog({ step: 'done', entries }),
        (e) => setLog({ step: 'failed', message: reason(e) }),
      ),
    [],
  )

  // Read at once, not when the page is opened: the first page says how many there are.
  useEffect(() => {
    if (!load) void reload()
  }, [load, reload])
  useEffect(() => void reloadLog(), [reloadLog])

  // Files come and go, so what can be cleaned is measured again when the list, or the window with it, is returned to after a while.
  // Not at every visit, never during a clean and never under a question; right before anything is deleted it is measured in any case.
  const listUp = page === 'space' && !!drill && !cleaned
  useEffect(() => {
    if (!listUp) return
    const renew = () => cleanStep.current === 'ready' && !confirming.current && Date.now() - measured.current > 60_000 && reloadClean()
    renew()
    window.addEventListener('focus', renew)
    return () => window.removeEventListener('focus', renew)
  }, [listUp, reloadClean])
  useEffect(() => {
    window.addEventListener('focus', askDisk)
    return () => window.removeEventListener('focus', askDisk)
  }, [askDisk])

  // The record is read each time it is opened: other pages add to it.
  useEffect(() => {
    if (page === 'log') void reloadLog()
  }, [page, reloadLog])

  // Both start from the list as it is now, not as it was drawn: a measurement may have come in since.
  const toggleClean = (id: CleanId) =>
    setClean((c) => {
      if (c?.step !== 'ready') return c
      const on = !c.picked.includes(id)
      const picked = on ? [...c.picked, id] : c.picked.filter((p) => p !== id)
      // Ticked again, it is all of it again.
      const mine = c.items.find((i) => i.id === id)?.from?.map((s) => s.key) ?? []
      const skip = on ? c.skip.filter((k) => !mine.includes(k)) : c.skip
      picks.current = picked
      if (on) skips.current = skips.current.filter((name) => !programs(mine).includes(name))
      return { ...c, picked, skip }
    })

  const toggleFolders = (id: CleanId, keys: string[]) =>
    setClean((c) => {
      const item = c?.step === 'ready' && c.items.find((i) => i.id === id)
      if (c?.step !== 'ready' || !item) return c
      const next = turnFolders(item, keys, c)
      picks.current = next.picked
      const mine = item.from?.map((s) => s.key) ?? []
      skips.current = [...skips.current.filter((name) => !programs(mine).includes(name)), ...programs(next.skip.filter((k) => mine.includes(k)))]
      return { ...c, ...next }
    })

  const pickAll = useCallback(
    () =>
      setClean((c) => {
        // Not while the list is measured again: it still holds what was just cleaned.
        if (c?.step !== 'ready' || c.refreshing) return c
        const picked = c.items.filter(tickable).map((i) => i.id)
        picks.current = picked
        skips.current = []
        return { ...c, picked, skip: [] }
      }),
    [],
  )

  /** A clean is under way. A second press of the same button is not a second clean. */
  const cleaning = useRef(false)

  const startClean = () => {
    if (clean?.step !== 'ready' || cleaning.current) return
    const { items, picked, skip } = clean
    return follow({ items, picked, skip, outcomes: [] }, async () => [await window.isweep.disk(), await window.isweep.clean(picked, skip)])
  }

  /** Shows a clean until it is over, and then what it came to. `work` resolves with the disk before it, and its result. */
  const follow = async (about: Omit<Extract<Clean, { step: 'working' }>, 'step'>, work: () => Promise<[before: Disk, result: CleanResult]>) => {
    cleaning.current = true
    // A measurement still under way must not put the list back over the clean.
    cleanScans.current++
    const { items } = about
    let done: CleanOutcome[] = []
    // What was opened of the list cannot be gone forward to: it would lie behind the clean and come up after it.
    setTrail((trailNow.current = closeCategories(trailNow.current)))
    setClean({ step: 'working', ...about })
    // An analysis still under way would count what is being deleted. It begins again afterwards.
    const cut = scanNow.current.step === 'running'
    if (cut) {
      analyses.current++
      void window.isweep.cancelAnalysis()
      previous.current = null
      setScan({ step: 'idle' })
    }
    setCleaned(null)
    setCleanError(null)
    let free: number | undefined
    let failed = false
    try {
      const [before, { outcomes, recorded }] = await work()
      const after = await window.isweep.disk()
      setDisk(after)
      free = after.free
      done = outcomes
      setCleaned({ outcomes, recorded, before, after })
      setSaid(`清理完成，腾出 ${sizeText(outcomes.reduce((n, o) => n + o.freed, 0))}`)
    } catch (e) {
      failed = true
      setCleanError(reason(e))
    }
    // Ticked for that clean, not for the next one, whether it went through or broke off half way.
    picks.current = []
    // Even a failed clean may have changed something. An analysis still running is dropped, here and in the main
    // process: a clean that was refused before it began does not stop it there.
    analyses.current++
    void window.isweep.cancelAnalysis()
    // The result stays, so more can be cleaned without reading the whole disk again. What was deleted is taken out of it;
    // after a clean that broke off nobody knows how much that was, and the page says that it is from before.
    setScan((s) => (s.step === 'done' ? { step: 'done', result: { ...settle(s.result, done), free: free ?? s.result.free }, note: failed ? '以下大小是清理前的数据，点“重新扫描”可以更新。' : undefined } : { step: 'idle' }))
    previous.current = null
    void reload()
    // What was listed stays in place while it is measured again, less what has just been deleted.
    const left = items.map((i) => ({ ...i, bytes: Math.max(0, i.bytes - (done.find((o) => o.id === i.id)?.freed ?? 0)) }))
    skips.current = []
    setClean({ step: 'ready', items: left, picked: [], skip: [], refreshing: true })
    cleaning.current = false
    if (cut) readDisk(true)
    reloadClean()
    void reloadLog()
  }

  /** What the last clean came to, as of now. */
  const cleanedNow = useRef(cleaned)
  cleanedNow.current = cleaned

  /** Whether it has been asked if a clean is under way: the window that started it can have been closed in the middle of it. */
  const [joined, setJoined] = useState(false)
  useEffect(() => {
    void window.isweep.runningClean().then(
      (now) => {
        if (now) {
          const { before, leaving, ...about } = now
          void follow(about, async () => [before, await window.isweep.joinClean()])
          if (leaving) setLeaving(true)
        }
        setJoined(true)
      },
      () => setJoined(true),
    )
  }, [])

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

  /** Which of the two arrows the keyboard was on when the page began to change. */
  const arrow = useRef<string>()
  /** To another place: a page comes from the side its name is on in the tab bar, what is opened comes from the right and leaves to it. */
  const move = useCallback((next: Trail) => {
    const [from, to] = [here(trailNow.current), here(next)]
    const within = from.page === 'space' && to.page === 'space'
    // A clean covers the first page and all that is opened on it: there is nowhere to go on it until it is over.
    if (within && cleanStep.current === 'working') return
    // What it came to covers them as well, and goes when one moves on. In one step with the page, so that nothing shows in between.
    const done = within && !!cleanedNow.current
    if (next === trailNow.current && !done) return
    const at = (page: PageId) => PAGES.findIndex(([id]) => id === page)
    const on = from.page !== to.page ? at(to.page) > at(from.page) : (done || next.at > trailNow.current.at) && !!to.drill
    trailNow.current = next
    arrow.current = document.activeElement?.closest('.hist button')?.getAttribute('aria-label') ?? undefined
    glide(on ? 'on' : 'back', () => {
      if (done) setCleaned(null)
      setTrail(trailNow.current)
    })
  }, [])
  // A page takes the button that was pressed away with it. The keyboard goes on from the same arrow, from what led to where
  // one has come back from, or from the main button; never from the top of the window.
  const last = useRef(trail)
  useLayoutEffect(() => {
    const was = here(last.current)
    if (last.current === trail) return
    last.current = trail
    if (document.activeElement !== document.body) return
    const at = (selector: string) => document.querySelector<HTMLElement>(`.pane ${selector}`)
    const led = was.drill && was.page === page ? (at(`[data-name="${was.drill}"]`) ?? at(`[data-name="big:${was.drill}"]`)) : null
    const same = arrow.current ? at(`.hist [aria-label="${arrow.current}"]`) : null
    ;(led ?? same ?? at('[data-first]') ?? at('[data-back]'))?.focus({ preventScroll: true })
  }, [trail, page])
  // The same when only what a clean came to has gone, and the place is the one it covered.
  const covered = useRef(!!cleaned)
  useLayoutEffect(() => {
    const was = covered.current
    covered.current = !!cleaned
    if (was && !cleaned && document.activeElement === document.body) document.querySelector<HTMLElement>('.pane [data-first]')?.focus({ preventScroll: true })
  }, [cleaned])
  const go = useCallback((to: PageId) => move(tab(trailNow.current, to)), [move])
  const home = useCallback(() => move(visit(trailNow.current, HOME)), [move])
  /** Done with what the last clean came to. */
  const finish = (to: 'home' | 'list') => move(visit(trailNow.current, to === 'home' ? HOME : LIST))
  const back = useCallback(() => move(step(trailNow.current, -1)), [move])
  const forward = useCallback(() => move(step(trailNow.current, 1)), [move])
  // The two side buttons of a mouse, as in Finder.
  useEffect(() => {
    const onUp = (e: MouseEvent) => {
      if (document.getElementById('root')!.inert) return
      if (e.button === 3) back()
      if (e.button === 4) forward()
    }
    window.addEventListener('mouseup', onUp)
    return () => window.removeEventListener('mouseup', onUp)
  }, [back, forward])
  /** Quitting was asked for during a clean. The question goes when the clean is over: then there is nothing left to cut short. */
  const [leaving, setLeaving] = useState(false)
  useEffect(() => {
    if (clean?.step !== 'working') setLeaving(false)
  }, [clean?.step])
  // Each thing of a clean is crossed off as it is finished.
  useEffect(() => window.isweep.onCleaned((outcome) => setClean((c) => (c?.step === 'working' ? { ...c, outcomes: [...c.outcomes.filter((o) => o.id !== outcome.id), outcome] } : c))), [])
  /** How many programs have something on in the background. */
  const running = useMemo(() => (load?.step === 'done' ? groupItems(load.list.items).filter(startsUp).length : undefined), [load])
  /** What the page that is up does for the menu bar. */
  const commands = useRef<Commands>({})
  useEffect(
    () =>
      window.isweep.onMenu((command) => {
        if (command === 'quit') return cleanStep.current === 'working' ? setLeaving(true) : void window.isweep.quit(false)
        // Not under a question.
        if (document.getElementById('root')!.inert) return
        if (command === 'space' || command === 'background' || command === 'log') return go(command)
        if (command === 'back') return back()
        if (command === 'forward') return forward()
        // Looking around is always possible; nothing else starts during a clean.
        if (cleanStep.current === 'working') return
        if (command === 'analyze') {
          const reading = scanStep.current === 'running'
          // One that is under way is shown, not begun again.
          if (reading || here(trailNow.current).page !== 'space') move(visit(trailNow.current, LIST))
          if (!reading) analyze()
        } else if (here(trailNow.current).page !== 'space') return
        else if (command === 'cancel') scanStep.current === 'running' && cancelAnalysis()
        // The page answers for the rest: only it knows whether what the command is about is on screen.
        else commands.current[command]?.()
      }),
    [analyze, back, cancelAnalysis, forward, go, move],
  )

  // Until macOS has said whether the disk can be read, nothing is drawn: the page would only flash before the question.
  if (!joined || access === undefined || place === undefined || (access === false && past === undefined))
    return (
      <>
        <Scene picture={{ alt: 0, fog: true }} />
        <div className="grab" />
        <section className="pane" />
      </>
    )

  /** Whether there is somewhere to go that way. Not under a clean, which covers the whole page. */
  const leads = (by: -1 | 1) => canStep(trail, by) && !(clean?.step === 'working' && page === 'space' && here(step(trail, by)).page === 'space')
  return (
    <Nav.Provider value={{ page, go, back: leads(-1) ? back : undefined, forward: leads(1) ? forward : undefined, home: page === 'space' && drill && clean?.step !== 'working' && !cleaned ? home : undefined, task: clean?.step === 'working' ? 'cleaning' : scan.step === 'running' ? 'reading' : undefined, running }}>
      <Sky />
      {page === 'space' && (
        <SpacePage
          noAccess={access === false}
          prompts={access !== true}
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
          drill={drill}
          open={(id) => move(visit(trailNow.current, { page: 'space', drill: id }))}
          back={back}
          finish={finish}
          openAccess={openAccess}
          toggle={toggleClean}
          toggleFolders={toggleFolders}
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
          cleaning={clean?.step === 'working'}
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
            // Without a list there is nothing to tick yet: go and read the disk.
            if (clean || scan.step === 'running' || scan.step === 'done') move(visit(trailNow.current, LIST))
            else {
              go('space')
              analyze()
            }
          }}
        />
      )}
      {page === 'log' && (
        <LogPage
          cleaning={clean?.step === 'working'}
          log={log ?? { step: 'loading' }}
          reload={reloadLog}
          openSpace={() => move(visit(trailNow.current, HOME))}
          restore={async (id) => {
            const change = await window.isweep.restore(id)
            void reload()
            return change
          }}
        />
      )}
      {/* All are asked over the page that is up, not instead of it: what iSweep is can be seen behind the question. */}
      {misplaced && <Move image={place === 'image'} stay={keep} />}
      {intro && <Ask past={past ?? 'never'} start={openAccess} skip={skip} />}
      {leaving && clean?.step === 'working' && (
        <Sheet
          title="正在清理，要退出吗？"
          note="已删除的内容无法恢复，其余内容不再清理。"
          onClose={() => setLeaving(false)}
          actions={
            <>
              <button type="button" className="btn" onClick={() => void window.isweep.quit(true)}>退出</button>
              <button type="button" className="btn pri" autoFocus onClick={() => setLeaving(false)}>继续清理</button>
            </>
          }
        />
      )}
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
      title={first ? '允许 iSweep 查看废纸篓' : '更新后需要重新授权'}
      note={
        first
          ? '请在系统设置里打开“完全磁盘访问权限”。iSweep 不联网，未经你确认不会删除文件。'
          : `${past === 'maybe' ? '如果之前授权过：' : ''}macOS 会把新版本当作另一个应用。iSweep 会清除旧的授权，再引导你重新添加。`
      }
      onClose={skip}
      actions={
        <>
          <button type="button" className="btn" onClick={skip}>以后再说</button>
          {/* It opens another app, so its name ends in an ellipsis. */}
          <button type="button" className="btn pri" autoFocus onClick={start}>{first ? '打开系统设置…' : '重新授权…'}</button>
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
      title="将 iSweep 移到“应用程序”？"
      note={
        failed ? (
          <span role="alert">移动失败。请手动把 iSweep 拖到“应用程序”，再重新打开。</span>
        ) : image ? (
          <>iSweep 正从安装盘运行。<br />推出安装盘后将无法使用。</>
        ) : (
          <>iSweep 不在“应用程序”里。<br />移过去后更方便授权。</>
        )
      }
      onClose={stay}
      actions={
        <>
          <button type="button" className="btn" onClick={stay}>不移动</button>
          <button type="button" className="btn pri" autoFocus aria-disabled={moving || undefined} onClick={go}>{moving ? '正在移动…' : '移动'}</button>
        </>
      }
    />
  )
}
