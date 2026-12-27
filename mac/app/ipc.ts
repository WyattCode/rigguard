// Everything the window can ask for. The window sends ids only, never paths or commands.
import { ipcMain, shell, type WebContents } from 'electron'
import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Worker } from 'node:worker_threads'
import type { Run } from '../engine/agents.ts'
import { readRecords, saveRecord } from '../engine/records.ts'
import { diskInfo, sizeOf } from '../engine/space.ts'
import { closeAgent, restoreAgent, type ToggleOptions } from '../engine/toggle.ts'
import type { BackgroundItem, BackgroundList, CategoryId, CleanId, CleanItem, CleanOutcome, SettingsPane, SpaceResult } from '../shared/types.ts'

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
  fullDisk: 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles',
}

function work<T>(data: unknown, onProgress?: (id: CategoryId) => void): Promise<T> {
  return new Promise((resolve, reject) => {
    const worker = new Worker(join(__dirname, 'worker.cjs'), { workerData: data })
    let settled = false
    worker.on('message', (m: { progress?: CategoryId; result?: T }) => {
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

export function registerIpc(env: Env): void {
  /** The items last shown in the window, by id. */
  const items = new Map<string, BackgroundItem>()
  let analysing: Promise<SpaceResult> | null = null
  const listeners = new Set<WebContents>()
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

  const measure = (kind: 'measure' | 'clean', ids: CleanId[]) =>
    work<(CleanItem & CleanOutcome)[]>({ kind, ids, home: env.home, sandbox: env.sandbox })

  ipcMain.handle('disk', () => diskInfo(env.home))

  ipcMain.handle('space:analyze', (event) => {
    listeners.add(event.sender)
    // A second request while one is running shares its result.
    analysing ??= work<SpaceResult>({ kind: 'space', options: { home: env.home, appDirs: env.appDirs } }, (id) => {
      for (const w of listeners) if (!w.isDestroyed()) w.send('space:progress', id)
    }).finally(() => {
      analysing = null
      listeners.clear()
    })
    return analysing
  })

  ipcMain.handle('background', background)

  ipcMain.handle('close', (_e, ids: string[]) =>
    exclusive(() =>
      ids.flatMap((id) => {
        const item = items.get(id)
        return item?.canClose ? [closeAgent(item, toggle)] : []
      }),
    ),
  )

  ipcMain.handle('restore', (_e, id: string) => exclusive(() => restoreAgent(id, toggle)))
  ipcMain.handle('records', () => readRecords(env.records).reverse())

  ipcMain.handle('clean:scan', async (): Promise<CleanItem[]> => {
    const measured: CleanItem[] = await measure('measure', CLEAN.filter((id) => id !== 'leftovers'))
    const orphans = await leftovers()
    measured.push({ id: 'leftovers', bytes: orphans.reduce((n, i) => n + sizeOf(i.file).bytes, 0), count: orphans.length, state: orphans.length ? 'ok' : 'absent' })
    return CLEAN.map((id) => measured.find((m) => m.id === id)!)
  })

  ipcMain.handle('clean', (_e, wanted: CleanId[]) =>
    exclusive(async () => {
      const ids = CLEAN.filter((id) => wanted.includes(id))
      // Fails before anything is deleted if the record file cannot be used.
      readRecords(env.records)
      const rules = ids.filter((id) => id !== 'leftovers')
      const outcomes: CleanOutcome[] = rules.length ? (await measure('clean', rules)).map(({ id, freed, failed }) => ({ id, freed, failed })) : []
      // After emptying the Trash, so what is moved there now can still be taken back.
      if (ids.includes('leftovers')) {
        let moved = 0
        let failed = 0
        for (const item of await leftovers()) {
          await env.trash(item.file).then(
            () => moved++,
            () => failed++,
          )
        }
        outcomes.push({ id: 'leftovers', freed: 0, failed, moved })
      }
      if (outcomes.length) saveRecord(env.records, { kind: 'clean', id: randomUUID(), at: Date.now(), outcomes })
      return outcomes
    }),
  )

  ipcMain.handle('fda', () => {
    try {
      readdirSync(join(env.home, '.Trash'))
      return true
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EPERM' ? false : null
    }
  })

  ipcMain.handle('settings', (_e, pane: SettingsPane) => (Object.hasOwn(PANES, pane) ? shell.openExternal(PANES[pane]) : undefined))

  ipcMain.handle('reveal', (_e, id: string) => {
    const item = items.get(id)
    if (item) shell.showItemInFolder(item.file)
  })
}
