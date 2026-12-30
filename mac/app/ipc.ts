// Everything the window can ask for. The window sends ids only, never paths or commands.
import { ipcMain, nativeImage, shell, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { lstatSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { Run } from '../engine/agents.ts'
import type { Plan, Target } from '../engine/clean.ts'
import { readRecords, saveRecord } from '../engine/records.ts'
import { diskInfo, sizeOf } from '../engine/space.ts'
import { closeAgent, restoreAgent, type ToggleOptions } from '../engine/toggle.ts'
import type { BackgroundItem, BackgroundList, Change, CleanId, CleanItem, CleanOutcome, CleanResult, Place, ScanProgress, SettingsPane, SpaceResult } from '../shared/types.ts'

export interface Env {
  home: string
  library: string
  appDirs: string[]
  uid: number
  /** Where the list of changes is kept. */
  records: string
  /** True with a made-up home folder: nothing outside it may be changed. */
  sandbox: boolean
  run: Run
  trash: (path: string) => Promise<void>
}

const CLEAN: CleanId[] = ['logs', 'browser', 'devcache', 'simulators', 'leftovers', 'trash']

const PANES: Record<SettingsPane, string> = {
  loginItems: 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension',
}

function work<T>(data: unknown, onProgress?: (progress: ScanProgress) => void, started?: (worker: Worker) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'worker.cjs'), { workerData: data })
    started?.(worker)
    let settled = false
    worker.on('message', (m: { progress?: ScanProgress; result?: T }) => {
      if (m.progress) return onProgress?.(m.progress)
      settled = true
      resolve(m.result as T)
    })
    worker.on('error', reject)
    worker.on('exit', (code) => {
      if (!settled) reject(new Error(`读取中断（${code}）`))
    })
  })
}

/** Registers the handlers. Returns a way to ask whether a change is being made right now. */
export function registerIpc(env: Env): { busy: () => boolean } {
  /** The items last shown in the window, by id. */
  const items = new Map<string, BackgroundItem>()
  let analysing: Promise<SpaceResult | null> | null = null
  /** Which analysis is current; moves on when a new one starts, when one is stopped and when the disk changes. */
  let analysis = 0
  const listeners = new Set<WebContents>()
  /** Windows already being watched for closing. */
  const watched = new WeakSet<WebContents>()
  let scanner: Worker | null = null
  const toggle: ToggleOptions = { uid: env.uid, run: env.run, records: env.records }

  // One change at a time: two at once could read each other's half-finished state.
  let busy = false
  const exclusive = async <T>(fn: () => T | Promise<T>): Promise<T> => {
    if (busy) throw new Error('上一个操作还没有完成')
    busy = true
    try {
      return await fn()
    } finally {
      busy = false
    }
  }

  const background = async () => {
    const { home, library, appDirs, uid } = env
    const list = await work<BackgroundList>({ kind: 'background', options: { home, library, appDirs, uid } })
    items.clear()
    for (const item of list.items) items.set(item.id, item)
    return list
  }

  /** Start-up files of programs that no longer exist, in the user's own folder only. */
  const leftovers = async () =>
    (await background()).items.filter((i) => i.orphan && i.scope === 'user' && dirname(i.file) === join(env.home, 'Library/LaunchAgents'))

  /** What the last scan showed. Cleaning deletes these and nothing that appeared later. */
  let planned = new Map<CleanId, Plan>()
  let scans = 0

  const inode = (path: string) => {
    try {
      return lstatSync(path).ino
    } catch {
      return 0
    }
  }
  const tilde = (path: string) => `~/${relative(env.home, path)}`

  const scan = async (): Promise<CleanItem[]> => {
    const scanNo = ++scans
    const ids = CLEAN.filter((id) => id !== 'leftovers')
    const plans = await work<Plan[]>({ kind: 'measure', ids, home: env.home, sandbox: env.sandbox })
    const orphans = await leftovers()
    plans.push({
      item: {
        id: 'leftovers',
        bytes: orphans.reduce((n, i) => n + sizeOf(i.file).bytes, 0),
        count: orphans.length,
        state: orphans.length ? 'ok' : 'absent',
        startup: orphans.map((i) => ({ name: i.name, file: tilde(i.file) })),
      },
      targets: orphans.map((i) => ({ path: i.file, ino: inode(i.file) })),
    })
    // A slower, older scan must not replace a newer one.
    if (scanNo === scans) planned = new Map(plans.map((p) => [p.item.id, p]))
    return CLEAN.map((id) => plans.find((p) => p.item.id === id)!.item)
  }

  const moveLeftovers = async (targets: Target[]): Promise<CleanOutcome> => {
    const files: string[] = []
    let failed = 0
    try {
      const shown = new Map(targets.map((t) => [t.path, t.ino]))
      for (const item of await leftovers()) {
        if (shown.get(item.file) !== inode(item.file)) continue
        await env.trash(item.file).then(
          () => files.push(tilde(item.file)),
          () => failed++,
        )
      }
    } catch {
      failed = targets.length - files.length
    }
    return { id: 'leftovers', freed: 0, failed, moved: files.length, files }
  }

  const clean = async (wanted: CleanId[]): Promise<CleanResult> => {
    const ids = CLEAN.filter((id) => wanted.includes(id))
    const plans = ids.map((id) => planned.get(id))
    if (!ids.length || plans.some((p) => !p)) throw new Error('列表过期了，什么都没删。请重新查看')
    // One look, one clean. A look still under way must not bring the list back.
    planned = new Map()
    scans++
    const moving = plans.find((p) => p!.item.id === 'leftovers')?.targets
    const entry = { kind: 'clean' as const, id: randomUUID(), at: Date.now() }
    // Written first: if the record cannot be kept, nothing is deleted.
    try {
      saveRecord(env.records, { ...entry, outcomes: [], unfinished: true, files: moving?.map((t) => tilde(t.path)) })
    } catch {
      throw new Error('记录写不进去，什么都没删')
    }
    const rules = plans.filter((p) => p!.item.id !== 'leftovers').map((p) => ({ id: p!.item.id, targets: p!.targets }))
    let outcomes: CleanOutcome[] = []
    try {
      if (rules.length) outcomes = await work<CleanOutcome[]>({ kind: 'clean', rules, home: env.home, sandbox: env.sandbox })
    } catch {
      outdate()
      throw new Error('清理中断了，可能已经删掉一部分。请重新查看')
    }
    // After emptying the Trash, so what is moved there now can still be taken back.
    if (moving) outcomes.push(await moveLeftovers(moving))
    outdate()
    let recorded = true
    try {
      saveRecord(env.records, { ...entry, outcomes })
    } catch {
      recorded = false
    }
    return { outcomes, recorded }
  }

  ipcMain.handle('disk', () => diskInfo(env.home))

  /** Reading only, so stopping half-way leaves nothing behind. The pending request then comes back empty. */
  const stop = () => {
    analysis++
    analysing = null
    listeners.clear()
    void scanner?.terminate()
    scanner = null
  }

  ipcMain.handle('space:analyze', (event) => {
    const sender = event.sender
    if (!watched.has(sender)) {
      watched.add(sender)
      // Nobody is left to show the result to once the window is closed.
      sender.once('destroyed', () => {
        if (listeners.delete(sender) && !listeners.size) stop()
      })
    }
    listeners.add(sender)
    // A second request while one is running shares its result.
    if (analysing) return analysing
    const no = ++analysis
    analysing = work<SpaceResult>(
      { kind: 'space', options: { home: env.home, appDirs: env.appDirs } },
      (progress) => {
        if (no !== analysis) return
        for (const w of listeners) if (!w.isDestroyed()) w.send('space:progress', progress)
      },
      (worker) => (scanner = worker),
    )
      .catch((e) => {
        // Stopped on purpose: no result, and not an error.
        if (no !== analysis) return null
        throw e
      })
      .finally(() => {
        if (no !== analysis) return
        analysing = null
        scanner = null
        listeners.clear()
      })
    return analysing
  })

  ipcMain.handle('space:cancel', stop)

  /** Sizes measured before a change are out of date: an analysis under way is dropped and the next request starts over. */
  const outdate = stop

  ipcMain.handle('background', background)

  const close = (ids: string[]): Change[] =>
    ids.map((id) => {
      const item = items.get(id)
      if (!item?.canClose) return { name: item?.name ?? '某一项', ok: false, message: '列表已经变了，没有改动' }
      try {
        return { ...closeAgent(item, toggle), label: item.label }
      } catch {
        return { name: item.name, label: item.label, ok: false, message: '出错了，请在“记录”里核对' }
      }
    })

  ipcMain.handle('close', (_e, ids: string[]) => exclusive(() => close(ids)))
  ipcMain.handle('restore', (_e, id: string) => exclusive(() => restoreAgent(id, toggle)))
  ipcMain.handle('records', () => readRecords(env.records).reverse())
  ipcMain.handle('clean:scan', scan)
  ipcMain.handle('clean', (_e, wanted: CleanId[]) => exclusive(() => clean(wanted)))

  ipcMain.handle('settings', (_e, pane: SettingsPane) => (Object.hasOwn(PANES, pane) ? shell.openExternal(PANES[pane]) : undefined))

  /** Icons already made, by app path. */
  const icons = new Map<string, Promise<string>>()
  ipcMain.handle('icon', (_e, id: string) => {
    const path = items.get(id)?.app
    if (!path) return ''
    let icon = icons.get(path)
    // The thumbnail service; asking for a file's icon gives a blank placeholder on current macOS.
    if (!icon) icons.set(path, (icon = nativeImage.createThumbnailFromPath(path, { width: 80, height: 80 }).then((i) => i.toDataURL(), () => '')))
    return icon
  })

  ipcMain.handle('reveal', (_e, id: string) => {
    const item = items.get(id)
    if (item) shell.showItemInFolder(item.file)
  })

  // Folders only, at fixed places: the window names one, it never gives a path.
  const places: Record<Place, string> = { apps: env.appDirs[0], personal: env.home, simulators: join(env.home, 'Library/Developer/CoreSimulator') }
  ipcMain.handle('show', async (_e, place: Place) => {
    if (!Object.hasOwn(places, place)) return
    try {
      // A link could point at an app, and opening that would start it.
      if (lstatSync(places[place]).isDirectory()) await shell.openPath(places[place])
    } catch {
      // Not there on this Mac.
    }
  })

  return { busy: () => busy }
}
