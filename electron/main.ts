import { app, BrowserWindow, clipboard, dialog, ipcMain, Menu, nativeTheme, shell } from 'electron';
import os from 'os';
import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import { getSnapshotsDir, loadCustomTargets, loadUserConfig, peekUserConfig, saveUserConfig, setIgnored, setKept } from './engine/config';
import { applyUpdateSettings, checkForUpdate, initUpdater, installUpdate, updateState } from './updater';
import { focusState, startFocus, stopFocus } from './engine/focus';
import { analyzeSpace } from './engine/space';
import { bootEffect } from './engine/effect';
import { applyBackgroundSettings, initBackground } from './background';
import { runSystemScan } from './engine/scanner';
import { cleanJunk, junkReport, recordClean, runSafeDailyClean } from './engine/junk';
import { executeActionPlan, isSnapshotId, listSnapshots, markFailedFromReport, rollbackSnapshot } from './engine/executor';
import { ActionItem, ExecuteResult, ScanPart, SpaceEntry, SpaceReport, StartupItem, SystemScanReport, UserConfig, QuickFacts } from './engine/types';
import { migrateLegacyData } from './engine/migrate';
import { isLowSpace, systemDrive } from './engine/lowSpace';
import { restoreAllBeforeUninstall } from './restoreAll';
import { memoryNow, sampleNow } from './engine/liveSample';
import { FEEDBACK_URL, feedbackText } from './engine/feedback';
import { CONFIRMATION_CANCELLED } from './engine/confirmation';
import { knownProcessNames, preferenceEvidence, runningProcessNames, validPreferenceKey, validPreferenceName } from './engine/preferences';
import { endOperation, enqueueReadOperation, isOperationActive, operationIdle, tryBeginOperation } from './operationLock';

// A settings-style window gains nothing from the GPU, and the GPU process is the largest thing left
// in memory while iSweep sits in the tray.
app.disableHardwareAcceleration();

// Started by the uninstaller: no window. It shares the normal single-instance lock so restore cannot
// race an execute/rollback in another process.
const restoreMode = process.argv.includes('--restore-all');

/** The zoom kept from before the app was renamed, for the first window only. */
let keptZoom = 0;
let migrationError = '';
/** Applied once the first window has loaded; getZoom answers with it before that. */
let pendingZoom = 0;

// Acquire before moving restore mode's userData: Electron scopes this lock to userData and exe name.
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  // Do not initialize Chromium with the normal profile just to show a dialog. NSIS reports the error.
  if (restoreMode) app.exit(1);
  else app.quit();
} else {
  // Only after holding the shared lock may restore mode move Chromium's files away from the normal profile.
  if (restoreMode) app.setPath('userData', path.join(os.tmpdir(), 'isweep-restore'));
  // Only the instance holding the lock may copy, and it must do so before Chromium opens its storage.
  // The uninstaller's run copies too: after an update that was never opened, the backups are still
  // under the old name.
  const migration = migrateLegacyData();
  keptZoom = migration.zoom;
  migrationError = migration.error ?? '';
}

let mainWindow: BrowserWindow | null = null;
let lastReport: SystemScanReport | null = null;
let lastSpace: SpaceReport | null = null;
let lastInstallers: SpaceEntry[] = [];
let pendingPage = '';
let quitApproved = false;
let quitDialogOpen = false;
const MIN_ZOOM = 0.7;
const MAX_ZOOM = 1.5;
const ZOOM_STEP = 0.1;

function zoomPct(factor: number): number {
  const safe = Number.isFinite(factor) ? factor : 1;
  return Math.round(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, safe)) * 100);
}

function applyZoom(win: BrowserWindow, factor: number): number {
  const pct = zoomPct(factor);
  pendingZoom = 0;
  if (win.isDestroyed()) return pct;
  win.webContents.setZoomFactor(pct / 100);
  win.webContents.send('iguard:zoom-changed', pct);
  return pct;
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
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0c0c0d' : '#eeeef1',
    title: 'iSweep',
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

  const initialZoom = pendingZoom || keptZoom;
  if (initialZoom) {
    const win = mainWindow;
    keptZoom = 0;
    pendingZoom = initialZoom;
    win.webContents.once('did-finish-load', () => {
      if (pendingZoom !== initialZoom || win.isDestroyed()) return;
      applyZoom(win, initialZoom);
    });
  }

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
  if (!mainWindow || mainWindow.isDestroyed()) {
    pendingPage = page || '';
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.focus();
  if (page) {
    if (mainWindow.webContents.isLoading()) pendingPage = page;
    else mainWindow.webContents.send('iguard:goto', page);
  }
}

app.on('second-instance', (_event, argv: string[]) => {
  // A restore primary never opens a window; a normal primary ignores restore requests.
  if (restoreMode || argv.includes('--restore-all')) return;
  if (app.isReady()) openWindow();
});

app.whenReady().then(async () => {
  if (!gotLock) return;
  app.setAppUserModelId('com.wyatt.rigguard');
  if (restoreMode) {
    if (migrationError) {
      await dialog.showMessageBox({ type: 'error', title: 'iSweep', message: '旧数据迁移未完成，卸载已中止', detail: migrationError, buttons: ['确定'], noLink: true });
      app.exit(1);
      return;
    }
    try {
      await restoreAllBeforeUninstall();
      app.exit(0);
    } catch {
      app.exit(1);
    }
    return;
  }
  // Anything left frozen by a crash or a forced shutdown is thawed first.
  if (focusState().active) await stopFocus().catch(() => {});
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

let quitRetryPending = false;
function retryQuitWhenIdle(check: () => boolean = () => true): void {
  if (quitRetryPending) return;
  quitRetryPending = true;
  void operationIdle().then(() => {
    quitRetryPending = false;
    if (!check()) return;
    if (isOperationActive()) {
      retryQuitWhenIdle(check);
      return;
    }
    app.quit();
  });
}

// Unless the user switched the guard on (or focus mode is running), closing the window ends everything.
// The window itself is destroyed either way, so a resident iSweep holds no page in memory.
app.on('window-all-closed', () => {
  if (!gotLock || restoreMode || quitApproved) return;
  const resident = peekUserConfig().guardEnabled || focusState().active;
  if (!resident) {
    if (isOperationActive()) {
      retryQuitWhenIdle(() => gotLock && !restoreMode && !quitApproved && !peekUserConfig().guardEnabled && !focusState().active);
    } else {
      app.quit();
    }
  }
});

// Never exit without approval or while programs are still frozen. This also covers tray quit and
// updater paths which call app.quit() without going through an IPC handler.
let focusQuitPending = false;
app.on('before-quit', (event) => {
  if (!gotLock || restoreMode) return;
  if (isOperationActive()) {
    event.preventDefault();
    if (quitDialogOpen || focusQuitPending || quitRetryPending) return;
    quitDialogOpen = true;
    void dialog.showMessageBox({
      type: 'warning',
      title: 'iSweep',
      message: '另一个操作正在进行',
      detail: '可取消本次退出，或在当前操作完成后继续。',
      buttons: ['取消', '完成后继续'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    }).then(({ response }) => {
      quitDialogOpen = false;
      if (response === 1) retryQuitWhenIdle(() => gotLock && !restoreMode);
    }, () => {
      quitDialogOpen = false;
    });
    return;
  }
  if (!quitApproved) {
    event.preventDefault();
    if (quitDialogOpen || focusQuitPending || !tryBeginOperation()) return;
    quitDialogOpen = true;
    void dialog.showMessageBox({
      type: 'warning',
      title: 'iSweep',
      message: '退出 iSweep？',
      detail: '退出将结束程序；如有专注恢复或下载更新，也会一并处理。',
      buttons: ['取消', '退出'],
      defaultId: 0,
      cancelId: 0,
      noLink: true
    }).then(({ response }) => {
      quitDialogOpen = false;
      if (response !== 1) {
        endOperation();
        if (!mainWindow || mainWindow.isDestroyed()) openWindow();
        return;
      }
      quitApproved = true;
      endOperation();
      app.quit();
    }, () => {
      quitDialogOpen = false;
      endOperation();
      if (!mainWindow || mainWindow.isDestroyed()) openWindow();
    });
    return;
  }
  if (!focusState().active) return;
  event.preventDefault();
  if (focusQuitPending || !tryBeginOperation()) return;
  focusQuitPending = true;
  void stopFocus().then((state) => {
    focusQuitPending = false;
    endOperation();
    if (state.active) {
      quitApproved = false;
      dialog.showMessageBoxSync({
        type: 'error',
        title: 'iSweep',
        message: '无法恢复被暂停的程序，iSweep 将继续运行。',
        detail: state.error || '请稍后重试，或在任务管理器中结束 iSweep 后重新打开。'
      });
      return;
    }
    app.quit();
  }, (e) => {
    focusQuitPending = false;
    endOperation();
    quitApproved = false;
    dialog.showMessageBoxSync({
      type: 'error',
      title: 'iSweep',
      message: '无法恢复被暂停的程序，iSweep 将继续运行。',
      detail: e instanceof Error ? e.message : String(e)
    });
  });
});

/** Services switched off from this app stay in the startup list so they can be switched back on. */
function managedServices(): string[] {
  const fromHistory = listSnapshots()
    .filter((s) => !s.restored)
    .flatMap((s) => s.items)
    .filter((i) => i.kind === 'set_startup' && !i.restored)
    .map((i) => (i.prevState as { item?: StartupItem } | undefined)?.item)
    .filter((i): i is StartupItem => i?.source === 'service')
    .map((i) => i.name)
    .filter((name): name is string => typeof name === 'string' && name.length > 0);
  const blocked = new Set(loadUserConfig().blockedKeys);
  return [
    ...new Set([
      ...fromHistory,
      ...loadCustomTargets()
        .filter((t) => blocked.has(t.key))
        .flatMap((t) => t.serviceNames)
        .filter((name): name is string => typeof name === 'string' && name.length > 0)
    ])
  ];
}

function stringArrayField(value: unknown, fallback: string[]): string[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value)) throw new Error('无效的字符串数组');
  const result: string[] = [];
  for (const entry of Array.from(value)) {
    if (typeof entry !== 'string' || !entry.trim()) throw new Error('无效的字符串数组元素');
    const trimmed = entry.trim();
    if (!result.includes(trimmed)) result.push(trimmed);
  }
  return result;
}

/** Only the fields the pages edit; blocked programs and timestamps are owned by the engine. */
function saveEditableConfig(next: UserConfig): UserConfig {
  const current = peekUserConfig();
  if (!next || typeof next !== 'object' || Array.isArray(next)) return current;
  const saved = saveUserConfig({
    ...current,
    whitelistProcesses: stringArrayField(next.whitelistProcesses, current.whitelistProcesses),
    focusList: stringArrayField(next.focusList, current.focusList),
    guardEnabled: typeof next.guardEnabled === 'boolean' ? next.guardEnabled : current.guardEnabled,
    launchAtLogin: typeof next.launchAtLogin === 'boolean' ? next.launchAtLogin : current.launchAtLogin,
    autoCleanWeekly: typeof next.autoCleanWeekly === 'boolean' ? next.autoCleanWeekly : current.autoCleanWeekly,
    autoUpdate: typeof next.autoUpdate === 'boolean' ? next.autoUpdate : current.autoUpdate
  });
  if (saved.guardEnabled !== current.guardEnabled || saved.launchAtLogin !== current.launchAtLogin) applyBackgroundSettings();
  if (saved.autoUpdate !== current.autoUpdate) applyUpdateSettings();
  return saved;
}

function mainSenderWindow(event: Electron.IpcMainInvokeEvent): BrowserWindow {
  const win = mainWindow;
  if (!win || win.isDestroyed() || event.sender !== win.webContents) throw new Error('无效的调用来源');
  return win;
}

/** A compromised renderer cannot approve a system change by calling an exposed IPC method. */
async function confirmDangerous(event: Electron.IpcMainInvokeEvent, title: string, detail: string, confirmLabel = '确认'): Promise<void> {
  const win = mainSenderWindow(event);
  const { response } = await dialog.showMessageBox(win, {
    type: 'warning',
    title: 'iSweep',
    message: title,
    detail,
    buttons: ['取消', confirmLabel],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (response !== 1) throw new Error(CONFIRMATION_CANCELLED);
  mainSenderWindow(event);
}

const PREFERENCE_REPORT_MAX_AGE_MS = 60_000;

async function preferenceReport(fresh = false): Promise<SystemScanReport> {
  const age = lastReport ? Date.now() - Date.parse(lastReport.timestamp) : Number.NaN;
  if (!fresh && lastReport && lastReport.startupRead === true && Number.isFinite(age) && age >= 0 && age < PREFERENCE_REPORT_MAX_AGE_MS) return lastReport;
  const report = await runSystemScan(managedServices());
  lastReport = report;
  if (report.startupRead !== true) throw new Error('无法读取完整体检证据');
  return report;
}

function registerIpcHandlers(): void {
  ipcMain.handle('iguard:scan', (event) => enqueueReadOperation(async () => {
    const parts: ScanPart[] = [];
    lastReport = await runSystemScan(managedServices(), (part) => {
      parts.push(part);
      if (!event.sender.isDestroyed()) event.sender.send('iguard:scan-progress', parts);
    });
    return lastReport;
  }));

  ipcMain.handle('iguard:analyze-space', () => enqueueReadOperation(async () => {
    lastSpace = await analyzeSpace();
    return lastSpace;
  }));

  ipcMain.handle('iguard:junk-scan', (event) => enqueueReadOperation(async () => {
    const report = await junkReport((items) => {
      if (!event.sender.isDestroyed()) event.sender.send('iguard:junk-scan-progress', items);
    });
    lastInstallers = report.installers;
    return report;
  }));

  // The page sends rule ids only; which folders they stand for is decided here.
  ipcMain.handle('iguard:junk-clean', async (event, ids: unknown) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      const cleanIds = Array.isArray(ids) ? ids.filter((i): i is string => typeof i === 'string') : [];
      await confirmDangerous(event, '确认清理项目？', `将删除 ${cleanIds.length} 个已选清理项目，部分内容可能无法恢复。`, '清理');
      const result = await cleanJunk(cleanIds, {
        onProgress: (steps) => {
          if (!event.sender.isDestroyed()) event.sender.send('iguard:junk-progress', steps);
        }
      });
      recordClean(result);
      return result;
    } finally {
      endOperation();
    }
  });

  // Only paths that the analysis itself reported can be revealed.
  ipcMain.handle('iguard:sample-now', () => sampleNow());
  ipcMain.handle('iguard:memory-now', () => memoryNow());

  ipcMain.handle('iguard:show-in-folder', (_event, target: string) => {
    const known = [...(lastSpace?.files || []), ...(lastSpace?.folders || []), ...lastInstallers].some((e) => e.path === target);
    if (known) shell.showItemInFolder(target);
    return known;
  });

  ipcMain.handle('iguard:focus-state', () => focusState());
  ipcMain.handle('iguard:focus-start', async (event, _names: unknown) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      const configured = peekUserConfig().focusList;
      const shown = configured.join('、') || '（名单为空）';
      await confirmDangerous(event, '确认开始专注模式？', `将暂停：${shown}。之后可随时恢复。`, '开始专注');
      const state = await startFocus(configured);
      applyBackgroundSettings();
      return state;
    } finally {
      endOperation();
    }
  });
  ipcMain.handle('iguard:focus-stop', async (event) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      await confirmDangerous(event, '确认结束专注模式？', '将恢复本次暂停的程序。', '恢复程序');
      const state = await stopFocus();
      applyBackgroundSettings();
      return state;
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:daily-clean', async (event) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      await confirmDangerous(event, '确认清理临时文件？', '将删除 24 小时前的临时文件、程序崩溃记录和 Windows 错误报告，不清理缓存和回收站。', '清理');
      return await runSafeDailyClean();
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:execute', async (event, actions: ActionItem[]) => {
    if (!tryBeginOperation()) return { success: false, logs: [], error: '另一个操作正在进行，请稍候。' };
    try {
      const count = Array.isArray(actions) ? actions.length : 0;
      await confirmDangerous(event, '确认应用这些更改？', `将处理 ${count} 项系统更改，部分操作可能需要管理员授权。`, '应用更改');
      // Revalidate against a fresh report: a cached scan must not authorize an action after the
      // computer state or the selected entry has changed.
      lastReport = await runSystemScan(managedServices());
      if (lastReport.startupRead === false) return { success: false, logs: [], error: '无法读取完整启动项证据，未做任何更改' };
      return await executeActionPlan(
        actions,
        {
          apps: lastReport.discoveredApps,
          startup: lastReport.startup,
          sealed: lastReport.sealedTargets,
          processes: lastReport.processes,
          anomalies: lastReport.anomalies,
          tunings: lastReport.tunings,
          strict: true
        },
        (step) => {
          if (!event.sender.isDestroyed()) event.sender.send('iguard:exec-step', step);
        }
      );
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:update-state', () => updateState());
  ipcMain.handle('iguard:update-check', () => checkForUpdate());
  ipcMain.handle('iguard:update-install', async (event) => {
    if (updateState().status !== 'ready' || !tryBeginOperation()) return false;
    let handedOff = false;
    try {
      await confirmDangerous(event, '确认安装更新？', '安装更新可能替换程序文件并重启 iSweep。', '安装更新');
      // Programs frozen by focus mode are thawed only after confirmation.
      if (focusState().active) {
        const state = await stopFocus();
        if (state.active) return false;
      }
      quitApproved = true;
      endOperation();
      handedOff = true;
      const installed = installUpdate();
      if (!installed) quitApproved = false;
      return installed;
    } catch (e) {
      quitApproved = false;
      throw e;
    } finally {
      if (!handedOff) endOperation();
    }
  });

  ipcMain.handle('iguard:keep-programs', async (event, keys: unknown, kept: unknown) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      mainSenderWindow(event);
      if (!Array.isArray(keys) || typeof kept !== 'boolean') throw new Error('无效的程序偏好请求');
      const list: string[] = [];
      for (const key of Array.from(keys)) {
        if (typeof key !== 'string' || !key) throw new Error('无效的程序键');
        if (!list.includes(key)) list.push(key);
      }
      const current = peekUserConfig();
      if (list.length === 0) return current;
      const removing = kept === false;
      const evidence = preferenceEvidence(await preferenceReport(!removing));
      if (!list.every((key) => validPreferenceKey(evidence, key, removing ? current.keptKeys : []))) throw new Error('程序键不在当前体检证据中');
      return setKept(list, kept);
    } finally {
      endOperation();
    }
  });
  ipcMain.handle('iguard:ignore-program', async (event, key: unknown, name: unknown, ignored: unknown) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      mainSenderWindow(event);
      if (typeof key !== 'string' || !key || typeof name !== 'string' || !name || typeof ignored !== 'boolean') throw new Error('无效的忽略程序请求');
      const current = peekUserConfig();
      const removing = ignored === false;
      const evidence = preferenceEvidence(await preferenceReport(!removing));
      const existingNames = removing ? current.ignored : [];
      if (!validPreferenceKey(evidence, key, removing ? current.ignored.map((entry) => entry.key) : []) || !validPreferenceName(evidence, key, name, existingNames)) throw new Error('程序键或名称不在当前体检证据中');
      return setIgnored(key, name, ignored);
    } finally {
      endOperation();
    }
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

  ipcMain.handle('iguard:restart', async (event) => {
    if (!tryBeginOperation()) return false;
    try {
      await confirmDangerous(event, '立即重启电脑？', '请先保存正在编辑的文件。确认后将在 5 秒后重启。', '重启');
      return await new Promise<boolean>((resolve) => {
        execFile(path.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'shutdown.exe'), ['/r', '/t', '5'], { windowsHide: true }, (err) => resolve(!err));
      });
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:mark-failed', async (event, snapshotId: unknown) => {
    mainSenderWindow(event);
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      const id = typeof snapshotId === 'string' ? snapshotId : '';
      if (!isSnapshotId(id)) return false;
      const report = await runSystemScan(managedServices()).catch(() => undefined);
      if (!report || report.startupRead === false) return false;
      if (!markFailedFromReport(id, report)) throw new Error('无法更新备份状态');
      return true;
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:list-snapshots', async () => {
    return listSnapshots();
  });

  ipcMain.handle('iguard:rollback-many', async (event, refs: unknown) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      mainSenderWindow(event);
      if (!Array.isArray(refs)) throw new Error('无效的恢复请求');
      if (refs.length === 0) return [];
      const list = Array.from(refs, (ref): { snapshotId: string; actionIds: string[] } => {
        if (!ref || typeof ref !== 'object') throw new Error('无效的恢复请求');
        const r = ref as { snapshotId?: unknown; actionIds?: unknown };
        if (!isSnapshotId(r.snapshotId) || !Array.isArray(r.actionIds)) throw new Error('无效的恢复请求');
        const actionIds: string[] = [];
        for (const id of r.actionIds) {
          if (typeof id !== 'string' || id.length === 0) throw new Error('无效的恢复请求');
          actionIds.push(id);
        }
        return { snapshotId: r.snapshotId, actionIds };
      });
      await confirmDangerous(event, '确认恢复这些更改？', `将按顺序撤销 ${list.length} 个备份中的更改。`, '恢复');
      const results: ExecuteResult[] = [];
      for (const ref of list) {
        const result = await rollbackSnapshot(ref.snapshotId, ref.actionIds);
        results.push(result);
        if (!result.success) break;
      }
      return results;
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:rollback', async (event, snapshotId: unknown, actionIds?: unknown) => {
    if (!tryBeginOperation()) return { success: false, logs: [], error: '另一个操作正在进行，请稍候。' };
    try {
      let ids: string[] | undefined;
      if (actionIds !== undefined) {
        if (!Array.isArray(actionIds)) return { success: false, logs: [], error: '无效的操作编号' };
        const selected: string[] = [];
        for (const id of actionIds) {
          if (typeof id !== 'string' || id.length === 0) return { success: false, logs: [], error: '无效的操作编号' };
          selected.push(id);
        }
        ids = selected;
      }
      const snapshot = typeof snapshotId === 'string' ? snapshotId : '';
      if (!isSnapshotId(snapshot)) return { success: false, logs: [], error: '无效的备份编号' };
      await confirmDangerous(event, '确认撤销这些更改？', `将撤销备份 ${snapshot} 中 ${ids?.length ?? 0} 个项目。`, '撤销');
      // Rollback collects fresh inventory itself, including services named only by the snapshot.
      return await rollbackSnapshot(snapshot, ids);
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:get-config', async () => {
    return loadUserConfig();
  });

  ipcMain.handle('iguard:save-config', async (event, cfg: UserConfig) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    try {
      mainSenderWindow(event);
      const current = peekUserConfig();
      const candidate = cfg && typeof cfg === 'object' && !Array.isArray(cfg) ? cfg : current;
      const nextWhitelist = stringArrayField(candidate.whitelistProcesses, current.whitelistProcesses);
      const nextFocus = stringArrayField(candidate.focusList, current.focusList);
      const oldWhitelist = new Set(current.whitelistProcesses.map((name) => name.toLowerCase()));
      const oldFocus = new Set(current.focusList.map((name) => name.toLowerCase()));
      const whitelistAdded = nextWhitelist.some((name) => !oldWhitelist.has(name.toLowerCase()));
      const focusAdded = nextFocus.some((name) => !oldFocus.has(name.toLowerCase()));
      if (whitelistAdded || focusAdded) {
        const report = await preferenceReport(true);
        const known = knownProcessNames(report);
        const running = runningProcessNames(report);
        if (!nextWhitelist.every((name) => known.has(name.toLowerCase()) || oldWhitelist.has(name.toLowerCase()))) throw new Error('白名单包含未知进程名称');
        if (!nextFocus.every((name) => running.has(name.toLowerCase()) || oldFocus.has(name.toLowerCase()))) throw new Error('专注名单包含未运行进程');
      }
      const sensitive = (['guardEnabled', 'launchAtLogin', 'autoCleanWeekly', 'autoUpdate'] as const).filter((key) => typeof candidate[key] === 'boolean' && candidate[key] !== current[key]);
      if (sensitive.length > 0) {
        const labels: Record<string, string> = { guardEnabled: '后台守护', launchAtLogin: '开机启动', autoCleanWeekly: '每周自动清理', autoUpdate: '自动更新' };
        await confirmDangerous(event, '确认保存这些设置？', `将更改：${sensitive.map((key) => labels[key]).join('、')}。`, '保存设置');
      }
      return saveEditableConfig({ ...candidate, whitelistProcesses: nextWhitelist, focusList: nextFocus });
    } finally {
      endOperation();
    }
  });

  ipcMain.handle('iguard:open-snapshots-dir', async () => {
    const error = await shell.openPath(getSnapshotsDir());
    return !error;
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

  ipcMain.handle('iguard:get-zoom', () => {
    if (pendingZoom) return zoomPct(pendingZoom);
    return mainWindow && !mainWindow.isDestroyed() ? Math.round(mainWindow.webContents.getZoomFactor() * 100) : 100;
  });

  ipcMain.handle('iguard:set-zoom', (_event, pct: unknown) => {
    if (!mainWindow || mainWindow.isDestroyed()) return 100;
    pendingZoom = 0;
    const value = typeof pct === 'number' && Number.isFinite(pct) ? pct : 100;
    return applyZoom(mainWindow, value / 100);
  });

  ipcMain.handle('iguard:quit', async (event) => {
    if (!tryBeginOperation()) throw new Error('另一个操作正在进行，请稍候。');
    let handedOff = false;
    try {
      await confirmDangerous(event, '退出 iSweep？', '退出将结束程序；如有专注恢复或下载更新，也会一并处理。', '退出');
      quitApproved = true;
      endOperation();
      handedOff = true;
      app.quit();
    } catch (e) {
      quitApproved = false;
      throw e;
    } finally {
      if (!handedOff) endOperation();
    }
  });
}
