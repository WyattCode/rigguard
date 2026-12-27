import { contextBridge, ipcRenderer } from 'electron'
import type { Api, CategoryId } from '../shared/types.ts'

const subscribe = <T>(channel: string, cb: (value: T) => void) => {
  const listener = (_e: unknown, value: T) => cb(value)
  ipcRenderer.on(channel, listener)
  return () => void ipcRenderer.removeListener(channel, listener)
}

declare const __VERSION__: string

const api: Api = {
  version: __VERSION__,
  disk: () => ipcRenderer.invoke('disk'),
  analyze: () => ipcRenderer.invoke('space:analyze'),
  onProgress: (cb) => subscribe<CategoryId>('space:progress', cb),
  background: () => ipcRenderer.invoke('background'),
  close: (ids) => ipcRenderer.invoke('close', ids),
  cleanScan: () => ipcRenderer.invoke('clean:scan'),
  clean: (ids) => ipcRenderer.invoke('clean', ids),
  records: () => ipcRenderer.invoke('records'),
  restore: (id) => ipcRenderer.invoke('restore', id),
  fullDiskAccess: () => ipcRenderer.invoke('fda'),
  openSettings: (pane) => ipcRenderer.invoke('settings', pane),
  reveal: (id) => ipcRenderer.invoke('reveal', id),
  onOpenSettingsMenu: (cb) => subscribe<void>('menu:settings', cb),
}

contextBridge.exposeInMainWorld('isweep', api)
