// Everything the window can ask for. All of it reads; none of it changes the computer.
import { ipcMain, shell, type WebContents } from 'electron'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { Worker } from 'node:worker_threads'
import { diskInfo } from '../engine/space.ts'
import type { BackgroundList, CategoryId, SettingsPane, SpaceResult } from '../shared/types.ts'

export interface Env {
  home: string
  library: string
  appDirs: string[]
  uid: number
}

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
  /** Only paths the app itself listed can be revealed; the window never sends a path. */
  const files = new Map<string, string>()
  let analysing: Promise<SpaceResult> | null = null
  const listeners = new Set<WebContents>()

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

  ipcMain.handle('background', async () => {
    const list = await work<BackgroundList>({ kind: 'background', options: env })
    files.clear()
    for (const item of list.items) files.set(item.id, item.file)
    return list
  })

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
    const file = files.get(id)
    if (file) shell.showItemInFolder(file)
  })
}
