import { app, BrowserWindow, clipboard, ipcMain, Menu, nativeTheme, shell } from 'electron';
import os from 'os';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getSnapshotsDir, loadCustomTargets, loadUserConfig, saveUserConfig, setIgnored, setKept } from './engine/config';
import { applyUpdateSettings, checkForUpdate, initUpdater, installUpdate, updateState } from './updater';
import { focusState, startFocus, stopFocus } from './engine/focus';
import { resetMetrics } from './engine/history';
import { analyzeSpace } from './engine/space';
import { bootEffect } from './engine/effect';
import { applyBackgroundSettings, initBackground, staysResident } from './background';
import { runSystemScan } from './engine/scanner';
import { cleanJunk, junkReport, recordClean, runSafeDailyClean } from './engine/junk';
import { executeActionPlan, listSnapshots, markFailed, rollbackSnapshot } from './engine/executor';
import { ActionItem, ScanPart, SpaceEntry, SpaceReport, StartupItem, SystemScanReport, UserConfig, QuickFacts } from './engine/types';
import { migrateLegacyData } from './engine/migrate';
import { psq, runPsReadOnly } from './engine/powershell';
import { isLowSpace, systemDrive } from './engine/lowSpace';
import { restoreAllBeforeUninstall } from './restoreAll';
import { sampleNow } from './engine/liveSample';
import { FEEDBACK_URL, feedbackText } from './engine/feedback';

// A settings-style window gains nothing from the GPU, and the GPU process is the largest thing left
// in memory while iGuard sits in the tray.
app.disableHardwareAcceleration();

// Started by the uninstaller: no window, and it must run even while iGuard sits in the tray, so it
// takes no lock and keeps Chromium's own files away from the running copy's.
const restoreMode = process.argv.includes('--restore-all');
if (restoreMode) app.setPath('userData', path.join(os.tmpdir(), 'iguard-restore'));

// Strict single-instance lock so we never spawn duplicate Chromium instances
const gotLock = restoreMode || app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else if (!restoreMode) {
  // Only the instance holding the lock may copy, and it must do so before Chromium opens its storage.
  migrateLegacyData();
}

let mainWindow: BrowserWindow | null = null;
let lastReport: SystemScanReport | null = null;
let lastSpace: SpaceReport | null = null;
let lastInstallers: SpaceEntry[] = [];
let pendingPage = '';
/** Changes being made right now; an update must not restart the app under them. */
let working = 0;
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
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#101212' : '#eff1f1',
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

/** A page named by a notification: a window already open is told, a new one asks when it is ready. */
function openWindow(page?: string): void {
  if (!mainWindow) {
    pendingPage = page || '';
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  if (page) mainWindow.webContents.send('iguard:goto', page);
}

app.on('second-instance', () => {
  if (app.isReady()) openWindow();
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  app.setAppUserModelId('com.wyatt.rigguard');
  if (restoreMode) {
    await restoreAllBeforeUninstall().catch(() => {});
    app.exit(0);
    return;
  }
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
  initUpdater((state) => mainWindow?.webContents.send('iguard:update-changed', state));
});

// Unless the user switched the guard on (or focus mode is running), closing the window ends everything.
// The window itself is destroyed either way, so a resident iGuard holds no page in memory.
app.on('window-all-closed', () => {
  if (!restoreMode && !staysResident()) app.quit();
});

// Never exit while programs are still frozen.
app.on('before-quit', (event) => {
  if (!gotLock || restoreMode || !focusState().active) return;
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
    autoCleanWeekly: next.autoCleanWeekly === true,
    autoUpdate: next.autoUpdate !== false
  });
  applyBackgroundSettings();
  applyUpdateSettings();
  return saved;
}

function registerIpcHandlers(): void {
  ipcMain.handle('iguard:scan', async (event) => {
    const parts: ScanPart[] = [];
    lastReport = await runSystemScan(managedServices(), (part) => {
      parts.push(part);
      if (!event.sender.isDestroyed()) event.sender.send('iguard:scan-progress', parts);
    });
    return lastReport;
  });

  ipcMain.handle('iguard:analyze-space', async () => {
    lastSpace = await analyzeSpace();
    return lastSpace;
  });

  ipcMain.handle('iguard:junk-scan', async (event) => {
    const report = await junkReport((items) => {
      if (!event.sender.isDestroyed()) event.sender.send('iguard:junk-scan-progress', items);
    });
    lastInstallers = report.installers;
    return report;
  });

  // The page sends rule ids only; which folders they stand for is decided here.
  ipcMain.handle('iguard:junk-clean', async (event, ids: unknown) => {
    working++;
    try {
      const result = await cleanJunk(Array.isArray(ids) ? ids.filter((i) => typeof i === 'string') : [], {
        onProgress: (steps) => {
          if (!event.sender.isDestroyed()) event.sender.send('iguard:junk-progress', steps);
        }
      });
      recordClean(result);
      return result;
    } finally {
      working--;
    }
  });

  // Only paths that the analysis itself reported can be revealed.
  ipcMain.handle('iguard:sample-now', () => sampleNow());

  ipcMain.handle('iguard:show-in-folder', (_event, target: string) => {
    const known = [...(lastSpace?.files || []), ...(lastSpace?.folders || []), ...lastInstallers].some((e) => e.path === target);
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
    working++;
    try {
      return await runSafeDailyClean();
    } finally {
      working--;
    }
  });

  ipcMain.handle('iguard:execute', async (event, actions: ActionItem[]) => {
    working++;
    try {
      return await executeActionPlan(actions, { apps: lastReport?.apps || [], startup: lastReport?.startup || [], sealed: lastReport?.sealedTargets || [] }, (step) => {
        if (!event.sender.isDestroyed()) event.sender.send('iguard:exec-step', step);
      });
    } finally {
      working--;
    }
  });

  ipcMain.handle('iguard:update-state', () => updateState());
  ipcMain.handle('iguard:update-check', () => checkForUpdate());
  ipcMain.handle('iguard:update-install', async () => {
    if (working > 0 || updateState().status !== 'ready') return false;
    // Programs frozen by focus mode are thawed before anything can replace the app.
    if (focusState().active) await stopFocus();
    return installUpdate();
  });

  ipcMain.handle('iguard:keep-programs', (_event, keys: unknown, kept: unknown) =>
    setKept(Array.isArray(keys) ? keys.filter((k): k is string => typeof k === 'string') : [], kept === true)
  );
  ipcMain.handle('iguard:ignore-program', (_event, key: unknown, name: unknown, ignored: unknown) =>
    setIgnored(String(key || ''), String(name || ''), ignored === true)
  );

  // The icons Windows shows for these programs. Electron's getFileIcon hands back the blank default
  // for some exes that do have one, so ask Windows' own extractor. Only exe paths are looked at.
  ipcMain.handle('iguard:program-icons', async (_event, paths: unknown): Promise<Record<string, string>> => {
    const list = Array.isArray(paths) ? paths.filter((p): p is string => typeof p === 'string' && /^[a-z]:\\.+\.exe$/i.test(p)).slice(0, 60) : [];
    if (list.length === 0) return {};
    const res = await runPsReadOnly(
      [
        "$ErrorActionPreference = 'SilentlyContinue'",
        'Add-Type -AssemblyName System.Drawing',
        `$icons = foreach ($p in @(${list.map(psq).join(',')})) {`,
        "  $data = ''",
        '  try { if (Test-Path -LiteralPath $p -PathType Leaf) {',
        '    $ms = New-Object System.IO.MemoryStream',
        '    [System.Drawing.Icon]::ExtractAssociatedIcon($p).ToBitmap().Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)',
        '    $data = [Convert]::ToBase64String($ms.ToArray())',
        '  } } catch {}',
        "  $data",
        '}',
        // One line per path, in order, so no path has to survive the trip back.
        "foreach ($d in $icons) { 'ICON:' + $d }"
      ].join('\n'),
      15000
    );
    const data = res.stdout.split(/\r?\n/).filter((l) => l.startsWith('ICON:'));
    const out: Record<string, string> = {};
    list.forEach((p, i) => {
      const png = data[i]?.slice(5);
      if (png) out[p] = `data:image/png;base64,${png}`;
    });
    return out;
  });

  // Cheap figures for the home page before a check has run.
  ipcMain.handle('iguard:boot-effect', (_event, seenAt: unknown, seenSince: unknown) => {
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
    return bootEffect(num(seenAt), num(seenSince));
  });

  ipcMain.handle('iguard:pending-page', () => {
    const page = pendingPage;
    pendingPage = '';
    return page;
  });

  ipcMain.handle('iguard:quick-facts', (): QuickFacts => {
    const gb = (bytes: number) => Math.round((bytes / 1024 ** 3) * 10) / 10;
    // Without an answer from Windows the drive figures are left out rather than guessed.
    const drive = systemDrive();
    return { totalRamGb: gb(os.totalmem()), freeRamGb: gb(os.freemem()), cFreeGb: drive?.freeGb ?? 0, cTotalGb: drive?.totalGb ?? 0, cLow: Boolean(drive && isLowSpace(drive.freeGb, drive.totalGb)), uptimeHours: os.uptime() / 3600 };
  });

  // Only these two Windows settings pages can be opened from a page.
  ipcMain.handle('iguard:open-settings', async (_event, which: string) => {
    const uri = which === 'power' ? 'ms-settings:powersleep' : which === 'animations' ? 'ms-settings:easeofaccess-visualeffects' : '';
    if (uri) await shell.openExternal(uri);
    return Boolean(uri);
  });

  // The text goes to the clipboard and nowhere else; sending it is up to the user.
  ipcMain.handle('iguard:copy-feedback', () => {
    clipboard.writeText(feedbackText(app.getVersion(), os.release(), listSnapshots()));
    return true;
  });
  ipcMain.handle('iguard:open-feedback', async () => {
    await shell.openExternal(FEEDBACK_URL);
    return true;
  });

  // The page asks the user first; Windows itself still lets programs object to closing.
  ipcMain.handle('iguard:restart', () => {
    execFile(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'shutdown.exe'), ['/r', '/t', '5'], { windowsHide: true });
    return true;
  });

  ipcMain.handle('iguard:mark-failed', async (_event, snapshotId: string, actionIds: string[]) => {
    markFailed(String(snapshotId), Array.isArray(actionIds) ? actionIds.map(String) : []);
  });

  ipcMain.handle('iguard:list-snapshots', async () => {
    return listSnapshots();
  });

  ipcMain.handle('iguard:rollback', async (_event, snapshotId: string, actionIds?: string[]) => {
    working++;
    try {
      return await rollbackSnapshot(snapshotId, actionIds);
    } finally {
      working--;
    }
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
