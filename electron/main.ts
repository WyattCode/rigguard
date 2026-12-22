import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { getSnapshotsDir, loadCustomTargets, loadUserConfig, saveUserConfig } from './engine/config';
import { focusState, startFocus, stopFocus } from './engine/focus';
import { resetMetrics } from './engine/history';
import { analyzeSpace } from './engine/space';
import { applyBackgroundSettings, initBackground, staysResident } from './background';
import { runSystemScan } from './engine/scanner';
import { runSafeDailyClean } from './engine/cleaner';
import { executeActionPlan, listSnapshots, rollbackSnapshot } from './engine/executor';
import { ActionItem, SpaceReport, StartupItem, SystemScanReport, UserConfig } from './engine/types';
import { migrateLegacyData } from './engine/migrate';

// A settings-style window gains nothing from the GPU, and the GPU process is the largest thing left
// in memory while iGuard sits in the tray.
app.disableHardwareAcceleration();

// Strict single-instance lock so we never spawn duplicate Chromium instances
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // Only the instance holding the lock may copy, and it must do so before Chromium opens its storage.
  migrateLegacyData();
}

let mainWindow: BrowserWindow | null = null;
let lastReport: SystemScanReport | null = null;
let lastSpace: SpaceReport | null = null;
const MIN_ZOOM = 0.7;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.1;

function applyZoom(win: BrowserWindow, factor: number): number {
  const clamped = Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, factor)) * 100) / 100;
  win.webContents.setZoomFactor(clamped);
  win.webContents.send('iguard:zoom-changed', Math.round(clamped * 100));
  return Math.round(clamped * 100);
}

function createWindow(): void {
  // Remove default Electron menu so built-in partial zoom accelerators don't conflict
  Menu.setApplicationMenu(null);

  const iconPath = path.join(__dirname, '..', 'build', 'icon.ico');
  mainWindow = new BrowserWindow({
    width: 1220,
    height: 780,
    minWidth: 940,
    minHeight: 620,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#202020' : '#f3f3f3',
    title: 'iGuard',
    icon: fs.existsSync(iconPath) ? iconPath : undefined,
    frame: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false
    }
  });

  // Deterministic Ctrl + (= / + / NumpadAdd / - / NumpadSubtract / 0) zoom handling
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt) return;
    if (!mainWindow) return;

    const code = input.code;
    const key = input.key;
    const current = mainWindow.webContents.getZoomFactor();

    if (key === '+' || key === '=' || code === 'Equal' || code === 'NumpadAdd') {
      event.preventDefault();
      applyZoom(mainWindow, current + ZOOM_STEP);
    } else if (key === '-' || key === '_' || code === 'Minus' || code === 'NumpadSubtract') {
      event.preventDefault();
      applyZoom(mainWindow, current - ZOOM_STEP);
    } else if (key === '0' || code === 'Digit0' || code === 'Numpad0') {
      event.preventDefault();
      applyZoom(mainWindow, 1.0);
    }
  });

  mainWindow.on('maximize', () => {
    mainWindow?.webContents.send('iguard:maximize-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('iguard:maximize-changed', false);
  });

  const devUrl = process.env.VITE_DEV_SERVER_URL;
  if (devUrl) {
    mainWindow.loadURL(devUrl);
  } else {
    mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function openWindow(): void {
  if (!mainWindow) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
}

app.on('second-instance', () => {
  if (app.isReady()) openWindow();
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  app.setAppUserModelId('com.wyatt.rigguard');
  // Anything left frozen by a crash or a forced shutdown is thawed first.
  if (focusState().active) await stopFocus();
  registerIpcHandlers();
  // Started by Windows at sign-in: go straight to the tray.
  if (!(process.argv.includes('--tray') && loadUserConfig().guardEnabled)) createWindow();
  initBackground({
    iconPath: path.join(__dirname, '..', 'build', 'icon.ico'),
    open: openWindow,
    focusChanged: () => mainWindow?.webContents.send('iguard:focus-changed', focusState())
  });
});

// Unless the user switched the guard on (or focus mode is running), closing the window ends everything.
// The window itself is destroyed either way, so a resident iGuard holds no page in memory.
app.on('window-all-closed', () => {
  if (!staysResident()) app.quit();
});

// Never exit while programs are still frozen.
app.on('before-quit', (event) => {
  if (!gotLock || !focusState().active) return;
  event.preventDefault();
  void stopFocus().finally(() => app.quit());
});

/** Services switched off from this app stay in the startup list so they can be switched back on. */
function managedServices(): string[] {
  const fromHistory = listSnapshots()
    .filter((s) => !s.restored)
    .flatMap((s) => s.items)
    .filter((i) => i.kind === 'set_startup')
    .map((i) => (i.prevState as { item?: StartupItem } | undefined)?.item)
    .filter((i): i is StartupItem => i?.source === 'service')
    .map((i) => i.name);
  const blocked = new Set(loadUserConfig().blockedKeys);
  return [...new Set([...fromHistory, ...loadCustomTargets().filter((t) => blocked.has(t.key)).flatMap((t) => t.serviceNames)])];
}

/** Only the fields the pages edit; blocked programs and timestamps are owned by the engine. */
function saveEditableConfig(next: UserConfig): UserConfig {
  const current = loadUserConfig();
  const names = (v: unknown, fallback: string[]) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : fallback);
  const saved = saveUserConfig({
    ...current,
    whitelistProcesses: names(next.whitelistProcesses, current.whitelistProcesses),
    focusList: names(next.focusList, current.focusList),
    guardEnabled: next.guardEnabled === true,
    launchAtLogin: next.launchAtLogin === true,
    autoCleanWeekly: next.autoCleanWeekly === true
  });
  applyBackgroundSettings();
  return saved;
}

function registerIpcHandlers(): void {
  ipcMain.handle('iguard:scan', async () => {
    lastReport = await runSystemScan(managedServices());
    return lastReport;
  });

  ipcMain.handle('iguard:analyze-space', async () => {
    lastSpace = await analyzeSpace();
    return lastSpace;
  });

  // Only paths that the analysis itself reported can be revealed.
  ipcMain.handle('iguard:show-in-folder', (_event, target: string) => {
    const known = [...(lastSpace?.files || []), ...(lastSpace?.folders || [])].some((e) => e.path === target);
    if (known) shell.showItemInFolder(target);
    return known;
  });

  ipcMain.handle('iguard:focus-state', () => focusState());
  ipcMain.handle('iguard:focus-start', async (_event, names: string[]) => {
    const state = await startFocus(Array.isArray(names) ? names.filter((n) => typeof n === 'string') : []);
    applyBackgroundSettings();
    return state;
  });
  ipcMain.handle('iguard:focus-stop', async () => {
    const state = await stopFocus();
    applyBackgroundSettings();
    return state;
  });

  ipcMain.handle('iguard:reset-history', () => {
    resetMetrics();
    return true;
  });

  ipcMain.handle('iguard:daily-clean', async () => {
    return runSafeDailyClean();
  });

  ipcMain.handle('iguard:execute', async (_event, actions: ActionItem[]) => {
    return await executeActionPlan(actions, { apps: lastReport?.apps || [], startup: lastReport?.startup || [] });
  });

  ipcMain.handle('iguard:list-snapshots', async () => {
    return listSnapshots();
  });

  ipcMain.handle('iguard:rollback', async (_event, snapshotId: string, actionIds?: string[]) => {
    return await rollbackSnapshot(snapshotId, actionIds);
  });

  ipcMain.handle('iguard:get-config', async () => {
    return loadUserConfig();
  });

  ipcMain.handle('iguard:save-config', async (_event, cfg: UserConfig) => {
    return saveEditableConfig(cfg);
  });

  ipcMain.handle('iguard:open-snapshots-dir', async () => {
    await shell.openPath(getSnapshotsDir());
    return true;
  });

  ipcMain.handle('iguard:win-minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('iguard:win-toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('iguard:win-is-maximized', () => {
    return mainWindow?.isMaximized() ?? false;
  });

  ipcMain.handle('iguard:win-close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('iguard:set-zoom', (_event, pct: number) => {
    if (!mainWindow) return 100;
    return applyZoom(mainWindow, pct / 100);
  });

  ipcMain.handle('iguard:quit', () => {
    app.quit();
  });
}
