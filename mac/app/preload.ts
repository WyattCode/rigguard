import { contextBridge, ipcRenderer } from 'electron'
import type { Api, ScanProgress } from '../shared/types.ts'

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
  cancelAnalysis: () => ipcRenderer.invoke('space:cancel'),
  onProgress: (cb) => subscribe<ScanProgress>('space:progress', cb),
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
  openAccessGuide: () => ipcRenderer.invoke('guide:open'),
  closeAccessGuide: () => ipcRenderer.invoke('guide:close'),
  guideInfo: () => ipcRenderer.invoke('guide:info'),
  openAccessSettings: () => ipcRenderer.invoke('guide:settings'),
  revealApp: () => ipcRenderer.invoke('guide:reveal'),
  dragApp: () => ipcRenderer.send('guide:drag'),
  accessGranted: () => ipcRenderer.invoke('guide:granted'),
  relaunch: () => ipcRenderer.invoke('guide:relaunch'),
  onAccessChanged: (cb) => subscribe<void>('access:changed', cb),
}

contextBridge.exposeInMainWorld('isweep', api)
