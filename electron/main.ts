import { app, BrowserWindow, ipcMain, Menu, nativeTheme, shell } from 'electron';
import fs from 'fs';
import path from 'path';
import { getSnapshotsDir, loadUserConfig, saveUserConfig } from './engine/config';
import { runSystemScan } from './engine/scanner';
import { runSafeDailyClean } from './engine/cleaner';
import { executeActionPlan, listSnapshots, rollbackSnapshot } from './engine/executor';
import { ActionItem, UserConfig } from './engine/types';

// Strict single-instance lock so we never spawn duplicate Chromium instances
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow: BrowserWindow | null = null;
const MIN_ZOOM = 0.7;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.1;

function applyZoom(win: BrowserWindow, factor: number): number {
  const clamped = Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, factor)) * 100) / 100;
  win.webContents.setZoomFactor(clamped);
  win.webContents.send('rigguard:zoom-changed', Math.round(clamped * 100));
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
    title: 'RigGuard — Windows 11 静谧护航',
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
    mainWindow?.webContents.send('rigguard:maximize-changed', true);
  });
  mainWindow.on('unmaximize', () => {
    mainWindow?.webContents.send('rigguard:maximize-changed', false);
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

app.on('second-instance', () => {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  }
});

app.whenReady().then(() => {
  registerIpcHandlers();
  createWindow();
});

// IRON RULE: Strictly zero background tray residency — closing the window exits 100% of processes
app.on('window-all-closed', () => {
  app.quit();
});

function registerIpcHandlers(): void {
  ipcMain.handle('rigguard:scan', async () => {
    return await runSystemScan();
  });

  ipcMain.handle('rigguard:daily-clean', async () => {
    return runSafeDailyClean();
  });

  ipcMain.handle('rigguard:execute', async (_event, actions: ActionItem[]) => {
    return await executeActionPlan(actions);
  });

  ipcMain.handle('rigguard:list-snapshots', async () => {
    return listSnapshots();
  });

  ipcMain.handle('rigguard:rollback', async (_event, snapshotId: string, actionIds?: string[]) => {
    return await rollbackSnapshot(snapshotId, actionIds);
  });

  ipcMain.handle('rigguard:get-config', async () => {
    return loadUserConfig();
  });

  ipcMain.handle('rigguard:save-config', async (_event, cfg: UserConfig) => {
    return saveUserConfig(cfg);
  });

  ipcMain.handle('rigguard:open-snapshots-dir', async () => {
    await shell.openPath(getSnapshotsDir());
    return true;
  });

  ipcMain.handle('rigguard:win-minimize', () => {
    mainWindow?.minimize();
  });

  ipcMain.handle('rigguard:win-toggle-maximize', () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) {
      mainWindow.unmaximize();
      return false;
    }
    mainWindow.maximize();
    return true;
  });

  ipcMain.handle('rigguard:win-is-maximized', () => {
    return mainWindow?.isMaximized() ?? false;
  });

  ipcMain.handle('rigguard:win-close', () => {
    mainWindow?.close();
  });

  ipcMain.handle('rigguard:set-zoom', (_event, pct: number) => {
    if (!mainWindow) return 100;
    return applyZoom(mainWindow, pct / 100);
  });

  ipcMain.handle('rigguard:quit', () => {
    app.quit();
  });
}
