import { app, BrowserWindow, dialog, Menu, nativeImage, Notification, Tray } from 'electron';
import { findTarget, loadUserConfig, saveUserConfig, type SealedTargetDef } from './engine/config';
import { belongsTo, endLeftover, lookAt, nextWatch, type WatchState } from './engine/blockedWatch';
import { runSafeDailyClean } from './engine/junk';
import { focusState, stopFocus } from './engine/focus';
import { psq, runPsReadOnly } from './engine/powershell';
import { lastReminded, saveReminded, shouldRemind, systemDrive } from './engine/lowSpace';
import { RUN_ENTRIES_PS, findNew, forgetSeen, newStartupText, parseRunEntries, readSeen, saveSeen } from './engine/newStartup';
import { endOperation, isOperationActive, operationIdle, tryBeginOperation } from './operationLock';
import type { FocusState } from './engine/types';

/**
 * Everything that happens while no window is open. All of it is opt-in: with the guard off,
 * closing the window still ends every iSweep process.
 */
const CHECK_EVERY_MS = 5 * 60 * 1000;
const QUIET_FOR_MS = 6 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

let tray: Tray | null = null;
let checkTimer: NodeJS.Timeout | null = null;
let firstCheck: NodeJS.Timeout | null = null;
let checking = false;
/** Keys seen over the limit last time: something is only reported when it stays that way. */
let lastHot = new Set<string>();
const notified = new Map<string, number>();
/** The latest notification of each kind. Unless something holds on to it, clicking it does nothing. */
const shown = new Map<string, Notification>();
/** Where each blocked program stood at the last look. */
const watch = new Map<string, WatchState>();
const LOOK_AGAIN_MS = 60 * 1000;
let lookAgain: NodeJS.Timeout | null = null;

interface Hooks {
  iconPath: string;
  /** Opens the window, on a given page when one is named. */
  open: (page?: string) => void;
  focusChanged: () => void;
}
let hooks: Hooks;

export function initBackground(h: Hooks): void {
  hooks = h;
  setInterval(() => void autoCleanIfDue().catch(() => {}), 60 * 60 * 1000);
  applyBackgroundSettings();
  // Cleaning is synchronous; let the window finish its first check before starting it.
  setTimeout(() => void autoCleanIfDue().catch(() => {}), 90 * 1000);
}

/** True when the app should outlive its window. */
export function staysResident(): boolean {
  return loadUserConfig().guardEnabled || focusState().active;
}

let applyQuitPending = false;
function applySettingsWhenIdle(): void {
  if (applyQuitPending) return;
  applyQuitPending = true;
  void operationIdle().then(() => {
    applyQuitPending = false;
    if (isOperationActive()) {
      applySettingsWhenIdle();
      return;
    }
    applyBackgroundSettings();
  });
}

export function applyBackgroundSettings(): void {
  const cfg = loadUserConfig();
  if (app.isPackaged) {
    // The installer moves this entry to the new name; a copy that was never installed has to do it here.
    app.setLoginItemSettings({ openAtLogin: false, name: 'iGuard' });
    app.setLoginItemSettings({ openAtLogin: cfg.guardEnabled && cfg.launchAtLogin, name: 'iSweep', args: ['--tray'] });
  }

  if (staysResident()) {
    if (!tray) {
      tray = new Tray(nativeImage.createFromPath(hooks.iconPath));
      tray.on('click', () => hooks.open());
    }
    refreshTray();
  } else if (tray) {
    tray.destroy();
    tray = null;
  }

  // With no window and no tray left, there is nothing for the process to show or do.
  if (!staysResident() && BrowserWindow.getAllWindows().length === 0 && app.isReady()) {
    if (isOperationActive()) applySettingsWhenIdle();
    else app.quit();
    return;
  }

  if (cfg.guardEnabled && !checkTimer) {
    checkTimer = setInterval(() => void runGuardCheck(), CHECK_EVERY_MS);
    if (!firstCheck) {
      firstCheck = setTimeout(() => {
        firstCheck = null;
        void runGuardCheck();
      }, 60 * 1000);
    }
  } else if (!cfg.guardEnabled && checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
    lastHot = new Set();
    notified.clear();
    forgetSeen();
    watch.clear();
    if (lookAgain) clearTimeout(lookAgain);
    lookAgain = null;
  }
  if (!cfg.guardEnabled && firstCheck) {
    clearTimeout(firstCheck);
    firstCheck = null;
  }
}

function refreshTray(): void {
  if (!tray) return;
  const focusing = focusState().active;
  tray.setToolTip(focusing ? 'iSweep · 专注模式中' : 'iSweep · 后台守护中');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 iSweep', click: () => hooks.open() },
      ...(focusing
        ? [{
            label: '结束专注模式',
            click: () => void stopFocusFromTray()
          }]
        : []),
      { type: 'separator' },
      { label: '退出', click: () => app.quit() }
    ])
  );
}

async function stopFocusFromTray(): Promise<void> {
  if (!tryBeginOperation()) {
    notify('focus_stop_busy', '无法结束专注模式', '另一个操作正在进行，请稍候。', 'services');
    return;
  }
  let state: FocusState | null = null;
  let failure = '';
  try {
    const response = await showBox({
      type: 'warning',
      message: '确认结束专注模式？',
      detail: '将恢复本次暂停的程序。',
      buttons: ['取消', '恢复程序'],
      defaultId: 0,
      cancelId: 0
    });
    if (response !== 1) return;
    state = await stopFocus();
  } catch (e) {
    failure = e instanceof Error ? e.message : String(e);
  } finally {
    endOperation();
  }
  // Releasing first lets applyBackgroundSettings quit without fighting the operation guard.
  applyBackgroundSettings();
  hooks.focusChanged();
  if (failure) notify('focus_stop', '结束专注模式失败', failure, 'services');
  else if (state?.active) notify('focus_stop', '结束专注模式失败', state.error || '部分程序未能恢复，点击打开 iSweep 查看。', 'services');
}

function notify(key: string, title: string, body: string, onClick?: string | (() => void)): void {
  const last = notified.get(key);
  // These two keep their own record of when they last spoke.
  if (key !== 'low_space' && !key.startsWith('left_') && last && Date.now() - last < QUIET_FOR_MS) return;
  if (!Notification.isSupported()) return;
  notified.set(key, Date.now());
  const n = new Notification({ title, body, icon: hooks.iconPath });
  n.on('click', () => (typeof onClick === 'function' ? onClick() : hooks.open(onClick)));
  n.on('close', () => {
    if (shown.get(key) === n) shown.delete(key);
  });
  shown.set(key, n);
  n.show();
}

/** Free space costs nothing to read, so it is looked at on every pass. */
function remindIfLowSpace(): void {
  const drive = systemDrive();
  if (!drive || !shouldRemind(drive.freeGb, drive.totalGb, lastReminded(), Date.now())) return;
  if (!Notification.isSupported()) return;
  saveReminded({ at: Date.now(), freeGb: drive.freeGb });
  notify('low_space', `${drive.drive.replace(/:$/, '')} 盘剩余 ${drive.freeGb} GB`, '可用空间不足，会影响系统更新和运行速度。点击打开垃圾清理。', 'clean');
}

export async function autoCleanIfDue(): Promise<void> {
  // A due timer skips rather than queues behind a window operation; the next hourly pass retries.
  if (!tryBeginOperation()) return;
  try {
    const cfg = loadUserConfig();
    if (!cfg.autoCleanWeekly) return;
    if (cfg.lastAutoCleanAt && Date.now() - Date.parse(cfg.lastAutoCleanAt) < WEEK_MS) return;
    const res = await runSafeDailyClean();
    if (!res.success) return;
    // Commit only after success. A crash or interrupted clean remains due instead of looking completed.
    const latest = loadUserConfig();
    if (!latest.autoCleanWeekly) return;
    saveUserConfig({ ...latest, lastAutoCleanAt: new Date().toISOString() });
    if (res.deletedFiles > 0) notify('autoclean', '每周清理已完成', res.message);
  } finally {
    endOperation();
  }
}

/** Said once each time a blocked program's window is closed and it stays behind. */
function tellLeftover(def: SealedTargetDef, now: { count: number; mb: number }): void {
  if (now.count === 0) return;
  notify(`left_${def.key}`, `${def.label} 仍在后台运行`, `窗口已关闭，占用 ${now.mb} MB 内存。点击可结束进程。`, () => void askToEnd(def));
}

let asking = false;

/** iSweep often has no window open here, so the box gets a hidden owner that keeps it above other programs. */
async function showBox(options: Electron.MessageBoxOptions): Promise<number> {
  const owner = new BrowserWindow({ show: false, width: 1, height: 1, frame: false, skipTaskbar: true, alwaysOnTop: true });
  owner.center();
  try {
    return (await dialog.showMessageBox(owner, { title: 'iSweep', noLink: true, ...options })).response;
  } finally {
    owner.destroy();
  }
}

/** Ending a program cannot be undone, so the click on the notification still asks. */
async function askToEnd(def: SealedTargetDef): Promise<void> {
  if (asking) return;
  asking = true;
  const tell = (message: string, detail = '') => showBox({ type: 'info', message, detail, buttons: ['确定'] });
  let locked = false;
  try {
    if (!tryBeginOperation()) {
      await tell('另一个操作正在进行，请稍候。');
      return;
    }
    locked = true;
    const now = await lookAt(def);
    if (now.count === 0) return void (await tell(`${def.label} 已退出。`));
    if (now.window) return void (await tell(`${def.label} 有打开的窗口，未结束。`));
    const response = await showBox({
      type: 'question',
      message: `结束 ${def.label}？`,
      detail: `该程序没有打开的窗口，占用 ${now.mb} MB 内存。\n结束后，正在进行的播放、下载和消息接收会中断。`,
      buttons: ['结束', '取消'],
      defaultId: 1,
      cancelId: 1
    });
    if (response !== 0) return;
    const res = await endLeftover(def);
    if (res.window) await tell(`${def.label} 有打开的窗口，未结束。`);
    else if (res.left > 0) await tell(`${def.label} 仍有 ${res.left} 个进程未结束。`, '可能需要管理员权限。可在 iSweep 的“后台程序”中重新禁用。');
  } catch (e) {
    await tell(`结束 ${def.label} 失败。`, e instanceof Error ? e.message : String(e));
  } finally {
    try {
      if (locked) endOperation();
    } finally {
      asking = false;
    }
  }
}

/** Said once for each program that puts itself into startup while the guard is on. */
function tellNewStartup(stdout: string, exitCode: number): void {
  const now = parseRunEntries(stdout, exitCode);
  if (!now) return;
  const { fresh, seen } = findNew(readSeen(), now);
  saveSeen(seen);
  if (fresh.length === 0) return;
  const text = newStartupText(fresh);
  notify(`new_${fresh.map((e) => e.key).join(',')}`, text.title, text.body, 'startup');
}

/** A much lighter pass than a full check: one short process sample and the blocked programs. */
export async function runGuardCheck(): Promise<void> {
  if (checking) return;
  if (!loadUserConfig().guardEnabled) return;
  checking = true;
  try {
    remindIfLowSpace();
    const cfg = loadUserConfig();
    const blocked = cfg.blockedKeys.map(findTarget).filter((d): d is NonNullable<typeof d> => Boolean(d));
    const services = blocked.flatMap((d) => d.serviceNames);
    const res = await runPsReadOnly(`
$ErrorActionPreference = 'SilentlyContinue'
$a = @{}
foreach ($p in Get-Process) { if ($null -ne $p.CPU) { $a[$p.Id] = $p.CPU } }
Start-Sleep -Seconds 3
$now = Get-Process
foreach ($g in ($now | Group-Object ProcessName)) {
  $d = 0.0
  foreach ($p in $g.Group) { if ($a.ContainsKey($p.Id) -and $null -ne $p.CPU) { $d += [math]::Max(0.0, $p.CPU - $a[$p.Id]) } }
  $h = ($g.Group | Measure-Object Handles -Sum).Sum
  Write-Output ("P|{0}|{1}|{2}" -f $g.Name, [math]::Round($d / 3.0 * 100.0, 0), [int]$h)
}
${blocked.length ? `foreach ($p in $now) { Write-Output ('B|{0}|{1}|{2}' -f $p.ProcessName, [int]($p.MainWindowHandle -ne 0), $p.Path) }` : ''}
${services.length ? `Get-Service -Name ${services.map(psq).join(',')} | Where-Object { $_.Status -eq 'Running' } | ForEach-Object { Write-Output ('S|' + $_.Name) }` : ''}
${RUN_ENTRIES_PS}
`, 30000);

    const lines = res.stdout.split(/\r?\n/);
    // R-END is emitted only after the process, service and startup reads have finished.
    if (res.exitCode !== 0 || !lines.includes('R-END')) return;
    const procs = lines.filter((l) => l.startsWith('P|')).map((l) => {
      const [, name, cpu, handles] = l.split('|');
      return { name, cpu: Number(cpu), handles: Number(handles) };
    });
    // Switched off while the sample was being taken.
    if (!loadUserConfig().guardEnabled) return;
    // A partial or malformed sample must not make missing programs look stopped.
    if (procs.length === 0 || procs.some((p) => !p.name || !Number.isFinite(p.cpu) || !Number.isFinite(p.handles))) return;
    const each = lines.filter((l) => l.startsWith('B|')).map((l) => {
      const [, name, window, exe] = l.split('|');
      return { name, window: window === '1', exe: exe || '' };
    });
    const running = new Set(lines.filter((l) => l.startsWith('S|')).map((l) => l.slice(2).toLowerCase()));
    const whitelist = new Set(cfg.whitelistProcesses.map((w) => w.toLowerCase()));

    const hot = new Set<string>();
    for (const p of procs) {
      const name = p.name.toLowerCase();
      if (whitelist.has(name) || ['idle', 'powershell', 'wmiprvse', 'isweep', 'iguard'].includes(name)) continue;
      if (p.cpu >= cfg.cpuSpikeThresholdPct || p.handles >= cfg.handleLeakThreshold) {
        hot.add(name);
        if (lastHot.has(name)) notify(`hot_${name}`, `${p.name} 占用持续过高`, '点击打开 iSweep 处理。');
      }
    }
    lastHot = hot;

    tellNewStartup(res.stdout, res.exitCode);

    for (const def of blocked) {
      const mine = each.filter((p) => belongsTo(def, p));
      const service = def.serviceNames.some((s) => s !== 'LightingService' && running.has(s.toLowerCase()));
      const before = watch.get(def.key);
      let window = mine.some((p) => p.window);
      let now = null;
      // The cheap sample also counts hidden helper windows, and takes no memory figures: look properly
      // when it matters. If that look fails, this program is left for the next pass.
      if (window || before === 'closing' || before === 'starting') {
        now = await lookAt(def).catch(() => null);
        if (!now) continue;
        window = now.window;
      }
      const { state, say } = nextWatch(before, { running: mine.length > 0 || service, window });
      watch.set(def.key, state);
      if (say === 'back') notify(`back_${def.key}`, '已禁用的程序再次运行', def.label, 'services');
      if (say === 'left' && now) tellLeftover(def, now);
    }
    const activeKeys = new Set(blocked.map((d) => d.key));
    for (const key of watch.keys()) if (!activeKeys.has(key)) watch.delete(key);
    // Something without a window gets its second look sooner than the next regular pass.
    if (!lookAgain && blocked.some((d) => ['closing', 'starting'].includes(watch.get(d.key) ?? ''))) {
      lookAgain = setTimeout(() => {
        lookAgain = null;
        void runGuardCheck();
      }, LOOK_AGAIN_MS);
    }
  } catch {
    // A failed pass is retried on the next timer tick.
  } finally {
    checking = false;
  }
}
