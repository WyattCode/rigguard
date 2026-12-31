import { contextBridge, ipcRenderer } from 'electron'
import type { Api, CleanOutcome, MenuCommand, ScanProgress } from '../shared/types.ts'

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
  clean: (ids, skip) => ipcRenderer.invoke('clean', ids, skip),
  onCleaned: (cb) => subscribe<CleanOutcome>('clean:progress', cb),
  runningClean: () => ipcRenderer.invoke('clean:running'),
  joinClean: () => ipcRenderer.invoke('clean:join'),
  quit: (sure) => ipcRenderer.invoke('quit', sure),
  records: () => ipcRenderer.invoke('records'),
  restore: (id) => ipcRenderer.invoke('restore', id),
  fullDiskAccess: () => ipcRenderer.invoke('fda'),
  accessPast: () => ipcRenderer.invoke('fda:past'),
  resetAccess: () => ipcRenderer.invoke('fda:reset'),
  place: () => ipcRenderer.invoke('place'),
  moveToApplications: () => ipcRenderer.invoke('place:move'),
  openSettings: (pane) => ipcRenderer.invoke('settings', pane),
  openPreferences: () => ipcRenderer.invoke('preferences'),
  reveal: (id) => ipcRenderer.invoke('reveal', id),
  show: (place) => ipcRenderer.invoke('show', place),
  icon: (id) => ipcRenderer.invoke('icon', id),
  onMenu: (cb) => subscribe<MenuCommand>('menu', cb),
  look: () => ipcRenderer.invoke('look'),
  setLook: (look) => ipcRenderer.invoke('look:set', look),
  openAccessGuide: () => ipcRenderer.invoke('guide:open'),
  closeAccessGuide: () => ipcRenderer.invoke('guide:close'),
  guideInfo: () => ipcRenderer.invoke('guide:info'),
  guidePlace: () => ipcRenderer.invoke('guide:place'),
  openAccessSettings: () => ipcRenderer.invoke('guide:settings'),
  revealApp: () => ipcRenderer.invoke('guide:reveal'),
  dragApp: () => ipcRenderer.send('guide:drag'),
  accessGranted: () => ipcRenderer.invoke('guide:granted'),
  relaunch: () => ipcRenderer.invoke('guide:relaunch'),
  onAccessChanged: (cb) => subscribe<void>('access:changed', cb),
}

contextBridge.exposeInMainWorld('isweep', api)
