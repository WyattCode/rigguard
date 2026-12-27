import { contextBridge, ipcRenderer } from 'electron'
import type { Api, CategoryId } from '../shared/types.ts'

const subscribe = <T>(channel: string, cb: (value: T) => void) => {
  const listener = (_e: unknown, value: T) => cb(value)
  ipcRenderer.on(channel, listener)
  return () => void ipcRenderer.removeListener(channel, listener)
}

const api: Api = {
  disk: () => ipcRenderer.invoke('disk'),
  analyze: () => ipcRenderer.invoke('space:analyze'),
  onProgress: (cb) => subscribe<CategoryId>('space:progress', cb),
  background: () => ipcRenderer.invoke('background'),
  fullDiskAccess: () => ipcRenderer.invoke('fda'),
  openSettings: (pane) => ipcRenderer.invoke('settings', pane),
  reveal: (id) => ipcRenderer.invoke('reveal', id),
  onOpenSettingsMenu: (cb) => subscribe<void>('menu:settings', cb),
}

contextBridge.exposeInMainWorld('isweep', api)
