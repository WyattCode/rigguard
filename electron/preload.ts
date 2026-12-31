import { contextBridge, ipcRenderer } from 'electron';
import {
  ActionItem,
  DailyCleanResult,
  ExecStep,
  ExecuteResult,
  QuickFacts,
  FocusState,
  JunkItem,
  JunkReport,
  JunkResult,
  BootEffect, BootWait, JunkStep, LiveSample, MemoryRow, ScanPart,
  SnapshotRecord,
  SpaceReport,
  SystemScanReport,
  UpdateState,
  UserConfig
} from './engine/types';

export interface IGuardApi {
  scan: () => Promise<SystemScanReport>;
  /** Which parts of the running check are finished. */
  onScanPart: (cb: (done: ScanPart[]) => void) => () => void;
  dailyClean: () => Promise<DailyCleanResult>;
  execute: (actions: ActionItem[]) => Promise<ExecuteResult>;
  listSnapshots: () => Promise<SnapshotRecord[]>;
  markFailed: (snapshotId: string) => Promise<boolean>;
  rollback: (snapshotId: string, actionIds?: string[]) => Promise<ExecuteResult>;
  rollbackMany: (refs: { snapshotId: string; actionIds: string[] }[]) => Promise<ExecuteResult[]>;
  getConfig: () => Promise<UserConfig>;
  saveConfig: (cfg: UserConfig) => Promise<UserConfig>;
  openSnapshotsDir: () => Promise<boolean>;
  analyzeSpace: () => Promise<SpaceReport>;
  junkScan: () => Promise<JunkReport>;
  /** Every item with the figures so far, several times a second while junkScan runs. */
  onJunkScan: (cb: (items: JunkItem[]) => void) => () => void;
  junkClean: (ids: string[]) => Promise<JunkResult>;
  /** The rule being cleaned, then 'admin' while Windows asks and 'approved' once it has said yes. */
  onJunkProgress: (cb: (steps: JunkStep[]) => void) => () => void;
  showInFolder: (path: string) => Promise<boolean>;
  focusState: () => Promise<FocusState>;
  focusStart: (names: string[]) => Promise<FocusState>;
  focusStop: () => Promise<FocusState>;
  onFocusChanged: (cb: (state: FocusState) => void) => () => void;
  winMinimize: () => Promise<void>;
  winToggleMaximize: () => Promise<boolean>;
  winIsMaximized: () => Promise<boolean>;
  winClose: () => Promise<void>;
  getZoom: () => Promise<number>;
  setZoom: (pct: number) => Promise<number>;
  onZoomChanged: (cb: (pct: number) => void) => () => void;
  onMaximizeChanged: (cb: (maximized: boolean) => void) => () => void;
  quit: () => Promise<void>;
  quickFacts: () => Promise<QuickFacts>;
  /** What earlier changes came to, once Windows was signed in to again. */
  bootEffect: (seenAt: number, seenSince: number) => Promise<BootEffect | BootWait | null>;
  openSettings: (which: 'power' | 'animations') => Promise<boolean>;
  restart: () => Promise<boolean>;
  onExecStep: (cb: (step: ExecStep) => void) => () => void;
  updateState: () => Promise<UpdateState>;
  updateCheck: () => Promise<void>;
  /** False when it cannot install right now. */
  updateInstall: () => Promise<boolean>;
  onUpdateChanged: (cb: (state: UpdateState) => void) => () => void;
  /** The page a notification asked for, if the window was opened by one. */
  pendingPage: () => Promise<string>;
  sampleNow: () => Promise<LiveSample>;
  memoryNow: () => Promise<MemoryRow[]>;
  copyFeedback: () => Promise<boolean>;
  openFeedback: () => Promise<boolean>;
  onGoto: (cb: (page: string) => void) => () => void;
  keepPrograms: (keys: string[], kept: boolean) => Promise<UserConfig>;
  ignoreProgram: (key: string, name: string, ignored: boolean) => Promise<UserConfig>;
}

// Remembered, so a page opened half way through a check does not show finished parts as still to do.
let partsDone: ScanPart[] = [];
ipcRenderer.on('iguard:scan-progress', (_e, done: ScanPart[]) => (partsDone = done));

const api: IGuardApi = {
  scan: () => {
    partsDone = [];
    return ipcRenderer.invoke('iguard:scan');
  },
  onScanPart: (cb) => {
    cb(partsDone);
    const listener = (_e: Electron.IpcRendererEvent, done: ScanPart[]) => cb(done);
    ipcRenderer.on('iguard:scan-progress', listener);
    return () => ipcRenderer.removeListener('iguard:scan-progress', listener);
  },
  dailyClean: () => ipcRenderer.invoke('iguard:daily-clean'),
  execute: (actions) => ipcRenderer.invoke('iguard:execute', actions),
  listSnapshots: () => ipcRenderer.invoke('iguard:list-snapshots'),
  markFailed: (snapshotId) => ipcRenderer.invoke('iguard:mark-failed', snapshotId),
  rollback: (snapshotId, actionIds) => ipcRenderer.invoke('iguard:rollback', snapshotId, actionIds),
  rollbackMany: (refs) => ipcRenderer.invoke('iguard:rollback-many', refs),
  getConfig: () => ipcRenderer.invoke('iguard:get-config'),
  saveConfig: (cfg) => ipcRenderer.invoke('iguard:save-config', cfg),
  openSnapshotsDir: () => ipcRenderer.invoke('iguard:open-snapshots-dir'),
  analyzeSpace: () => ipcRenderer.invoke('iguard:analyze-space'),
  junkScan: () => ipcRenderer.invoke('iguard:junk-scan'),
  onJunkScan: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, items: JunkItem[]) => cb(items);
    ipcRenderer.on('iguard:junk-scan-progress', listener);
    return () => ipcRenderer.removeListener('iguard:junk-scan-progress', listener);
  },
  junkClean: (ids) => ipcRenderer.invoke('iguard:junk-clean', ids),
  onJunkProgress: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, steps: JunkStep[]) => cb(steps);
    ipcRenderer.on('iguard:junk-progress', listener);
    return () => ipcRenderer.removeListener('iguard:junk-progress', listener);
  },
  showInFolder: (target) => ipcRenderer.invoke('iguard:show-in-folder', target),
  focusState: () => ipcRenderer.invoke('iguard:focus-state'),
  focusStart: (names) => ipcRenderer.invoke('iguard:focus-start', names),
  focusStop: () => ipcRenderer.invoke('iguard:focus-stop'),
  onFocusChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, state: FocusState) => cb(state);
    ipcRenderer.on('iguard:focus-changed', listener);
    return () => ipcRenderer.removeListener('iguard:focus-changed', listener);
  },
  pendingPage: () => ipcRenderer.invoke('iguard:pending-page'),
  sampleNow: () => ipcRenderer.invoke('iguard:sample-now'),
  memoryNow: () => ipcRenderer.invoke('iguard:memory-now'),
  copyFeedback: () => ipcRenderer.invoke('iguard:copy-feedback'),
  openFeedback: () => ipcRenderer.invoke('iguard:open-feedback'),
  onGoto: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, page: string) => cb(page);
    ipcRenderer.on('iguard:goto', listener);
    return () => ipcRenderer.removeListener('iguard:goto', listener);
  },
  winMinimize: () => ipcRenderer.invoke('iguard:win-minimize'),
  winToggleMaximize: () => ipcRenderer.invoke('iguard:win-toggle-maximize'),
  winIsMaximized: () => ipcRenderer.invoke('iguard:win-is-maximized'),
  winClose: () => ipcRenderer.invoke('iguard:win-close'),
  getZoom: () => ipcRenderer.invoke('iguard:get-zoom'),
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
  quickFacts: () => ipcRenderer.invoke('iguard:quick-facts'),
  bootEffect: (seenAt, seenSince) => ipcRenderer.invoke('iguard:boot-effect', seenAt, seenSince),
  openSettings: (which) => ipcRenderer.invoke('iguard:open-settings', which),
  restart: () => ipcRenderer.invoke('iguard:restart'),
  onExecStep: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, step: ExecStep) => cb(step);
    ipcRenderer.on('iguard:exec-step', listener);
    return () => ipcRenderer.removeListener('iguard:exec-step', listener);
  },
  updateState: () => ipcRenderer.invoke('iguard:update-state'),
  updateCheck: () => ipcRenderer.invoke('iguard:update-check'),
  updateInstall: () => ipcRenderer.invoke('iguard:update-install'),
  onUpdateChanged: (cb) => {
    const listener = (_e: Electron.IpcRendererEvent, state: UpdateState) => cb(state);
    ipcRenderer.on('iguard:update-changed', listener);
    return () => ipcRenderer.removeListener('iguard:update-changed', listener);
  },
  keepPrograms: (keys, kept) => ipcRenderer.invoke('iguard:keep-programs', keys, kept),
  ignoreProgram: (key, name, ignored) => ipcRenderer.invoke('iguard:ignore-program', key, name, ignored)
};

contextBridge.exposeInMainWorld('iguard', api);
