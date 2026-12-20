import { contextBridge, ipcRenderer } from 'electron';
import {
  ActionItem,
  DailyCleanResult,
  ExecuteResult,
  SnapshotRecord,
  SystemScanReport,
  UserConfig
} from './engine/types';

export interface RigGuardApi {
  scan: () => Promise<SystemScanReport>;
  dailyClean: () => Promise<DailyCleanResult>;
  execute: (actions: ActionItem[]) => Promise<ExecuteResult>;
  listSnapshots: () => Promise<SnapshotRecord[]>;
  rollback: (snapshotId: string, actionIds?: string[]) => Promise<ExecuteResult>;
  getConfig: () => Promise<UserConfig>;
  saveConfig: (cfg: UserConfig) => Promise<UserConfig>;
  openSnapshotsDir: () => Promise<boolean>;
  winMinimize: () => Promise<void>;
  winToggleMaximize: () => Promise<boolean>;
  winIsMaximized: () => Promise<boolean>;
  winClose: () => Promise<void>;
  setZoom: (pct: number) => Promise<number>;
  onZoomChanged: (cb: (pct: number) => void) => () => void;
  onMaximizeChanged: (cb: (maximized: boolean) => void) => () => void;
  quit: () => Promise<void>;
}

const api: RigGuardApi = {
  scan: () => ipcRenderer.invoke('rigguard:scan'),
  dailyClean: () => ipcRenderer.invoke('rigguard:daily-clean'),
  execute: (actions) => ipcRenderer.invoke('rigguard:execute', actions),
  listSnapshots: () => ipcRenderer.invoke('rigguard:list-snapshots'),
  rollback: (snapshotId, actionIds) => ipcRenderer.invoke('rigguard:rollback', snapshotId, actionIds),
  getConfig: () => ipcRenderer.invoke('rigguard:get-config'),
  saveConfig: (cfg) => ipcRenderer.invoke('rigguard:save-config', cfg),
  openSnapshotsDir: () => ipcRenderer.invoke('rigguard:open-snapshots-dir'),
  winMinimize: () => ipcRenderer.invoke('rigguard:win-minimize'),
  winToggleMaximize: () => ipcRenderer.invoke('rigguard:win-toggle-maximize'),
  winIsMaximized: () => ipcRenderer.invoke('rigguard:win-is-maximized'),
  winClose: () => ipcRenderer.invoke('rigguard:win-close'),
  setZoom: (pct) => ipcRenderer.invoke('rigguard:set-zoom', pct),
  onZoomChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, pct: number) => cb(pct);
    ipcRenderer.on('rigguard:zoom-changed', listener);
    return () => ipcRenderer.removeListener('rigguard:zoom-changed', listener);
  },
  onMaximizeChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, maximized: boolean) => cb(maximized);
    ipcRenderer.on('rigguard:maximize-changed', listener);
    return () => ipcRenderer.removeListener('rigguard:maximize-changed', listener);
  },
  quit: () => ipcRenderer.invoke('rigguard:quit')
};

contextBridge.exposeInMainWorld('rigguard', api);
