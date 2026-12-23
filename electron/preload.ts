import { contextBridge, ipcRenderer } from 'electron';
import {
  ActionItem,
  DailyCleanResult,
  ExecStep,
  ExecuteResult,
  QuickFacts,
  FocusState,
  SnapshotRecord,
  SpaceReport,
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
  analyzeSpace: () => Promise<SpaceReport>;
  showInFolder: (path: string) => Promise<boolean>;
  focusState: () => Promise<FocusState>;
  focusStart: (names: string[]) => Promise<FocusState>;
  focusStop: () => Promise<FocusState>;
  onFocusChanged: (cb: (state: FocusState) => void) => () => void;
  resetHistory: () => Promise<boolean>;
  winMinimize: () => Promise<void>;
  winToggleMaximize: () => Promise<boolean>;
  winIsMaximized: () => Promise<boolean>;
  winClose: () => Promise<void>;
  setZoom: (pct: number) => Promise<number>;
  onZoomChanged: (cb: (pct: number) => void) => () => void;
  onMaximizeChanged: (cb: (maximized: boolean) => void) => () => void;
  quit: () => Promise<void>;
  programIcons: (paths: string[]) => Promise<Record<string, string>>;
  quickFacts: () => Promise<QuickFacts>;
  openSettings: (which: 'power' | 'animations') => Promise<boolean>;
  restart: () => Promise<boolean>;
  onExecStep: (cb: (step: ExecStep) => void) => () => void;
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
  analyzeSpace: () => ipcRenderer.invoke('iguard:analyze-space'),
  showInFolder: (target) => ipcRenderer.invoke('iguard:show-in-folder', target),
  focusState: () => ipcRenderer.invoke('iguard:focus-state'),
  focusStart: (names) => ipcRenderer.invoke('iguard:focus-start', names),
  focusStop: () => ipcRenderer.invoke('iguard:focus-stop'),
  onFocusChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, state: FocusState) => cb(state);
    ipcRenderer.on('iguard:focus-changed', listener);
    return () => ipcRenderer.removeListener('iguard:focus-changed', listener);
  },
  resetHistory: () => ipcRenderer.invoke('iguard:reset-history'),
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
  quit: () => ipcRenderer.invoke('iguard:quit'),
  programIcons: (paths) => ipcRenderer.invoke('iguard:program-icons', paths),
  quickFacts: () => ipcRenderer.invoke('iguard:quick-facts'),
  openSettings: (which) => ipcRenderer.invoke('iguard:open-settings', which),
  restart: () => ipcRenderer.invoke('iguard:restart'),
  onExecStep: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, step: ExecStep) => cb(step);
    ipcRenderer.on('iguard:exec-step', listener);
    return () => ipcRenderer.removeListener('iguard:exec-step', listener);
  }
};

contextBridge.exposeInMainWorld('iguard', api);
