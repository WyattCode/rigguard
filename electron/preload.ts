import { contextBridge, ipcRenderer } from 'electron';
import {
  ActionItem,
  DailyCleanResult,
  ExecuteResult,
  SnapshotRecord,
  SystemScanReport,
  UserConfig
} from './engine/types';

export interface IGuardApi {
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

const api: IGuardApi = {
  scan: () => ipcRenderer.invoke('iguard:scan'),
  dailyClean: () => ipcRenderer.invoke('iguard:daily-clean'),
  execute: (actions) => ipcRenderer.invoke('iguard:execute', actions),
  listSnapshots: () => ipcRenderer.invoke('iguard:list-snapshots'),
  rollback: (snapshotId, actionIds) => ipcRenderer.invoke('iguard:rollback', snapshotId, actionIds),
  getConfig: () => ipcRenderer.invoke('iguard:get-config'),
  saveConfig: (cfg) => ipcRenderer.invoke('iguard:save-config', cfg),
  openSnapshotsDir: () => ipcRenderer.invoke('iguard:open-snapshots-dir'),
  winMinimize: () => ipcRenderer.invoke('iguard:win-minimize'),
  winToggleMaximize: () => ipcRenderer.invoke('iguard:win-toggle-maximize'),
  winIsMaximized: () => ipcRenderer.invoke('iguard:win-is-maximized'),
  winClose: () => ipcRenderer.invoke('iguard:win-close'),
  setZoom: (pct) => ipcRenderer.invoke('iguard:set-zoom', pct),
  onZoomChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, pct: number) => cb(pct);
    ipcRenderer.on('iguard:zoom-changed', listener);
    return () => ipcRenderer.removeListener('iguard:zoom-changed', listener);
  },
  onMaximizeChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, maximized: boolean) => cb(maximized);
    ipcRenderer.on('iguard:maximize-changed', listener);
    return () => ipcRenderer.removeListener('iguard:maximize-changed', listener);
  },
  quit: () => ipcRenderer.invoke('iguard:quit')
};

contextBridge.exposeInMainWorld('iguard', api);
