import { app, Menu, nativeImage, Notification, Tray } from 'electron';
import { findTarget, loadUserConfig, saveUserConfig } from './engine/config';
import { runSafeDailyClean } from './engine/junk';
import { focusState, stopFocus } from './engine/focus';
import { psq, runPsReadOnly } from './engine/powershell';
import { lastReminded, saveReminded, shouldRemind, systemDrive } from './engine/lowSpace';

/**
 * Everything that happens while no window is open. All of it is opt-in: with the guard off,
 * closing the window still ends every iGuard process.
 */
const CHECK_EVERY_MS = 5 * 60 * 1000;
const QUIET_FOR_MS = 6 * 60 * 60 * 1000;
const WEEK_MS = 7 * 24 * 60 * 60 * 1000;

let tray: Tray | null = null;
let checkTimer: NodeJS.Timeout | null = null;
let checking = false;
/** Keys seen over the limit last time: something is only reported when it stays that way. */
let lastHot = new Set<string>();
const notified = new Map<string, number>();

interface Hooks {
  iconPath: string;
  /** Opens the window, on a given page when one is named. */
  open: (page?: string) => void;
  focusChanged: () => void;
}
let hooks: Hooks;

export function initBackground(h: Hooks): void {
  hooks = h;
  setInterval(() => autoCleanIfDue(), 60 * 60 * 1000);
  applyBackgroundSettings();
  // Cleaning is synchronous; let the window finish its first check before starting it.
  setTimeout(() => autoCleanIfDue(), 90 * 1000);
}

/** True when the app should outlive its window. */
export function staysResident(): boolean {
  return loadUserConfig().guardEnabled || focusState().active;
}

export function applyBackgroundSettings(): void {
  const cfg = loadUserConfig();
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: cfg.guardEnabled && cfg.launchAtLogin, name: 'iGuard', args: ['--tray'] });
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

  if (cfg.guardEnabled && !checkTimer) {
    checkTimer = setInterval(() => void runGuardCheck(), CHECK_EVERY_MS);
    setTimeout(() => void runGuardCheck(), 60 * 1000);
  } else if (!cfg.guardEnabled && checkTimer) {
    clearInterval(checkTimer);
    checkTimer = null;
    lastHot = new Set();
  }
}

function refreshTray(): void {
  if (!tray) return;
  const focusing = focusState().active;
  tray.setToolTip(focusing ? 'iGuard · 专注模式中' : 'iGuard · 后台守护中');
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: '打开 iGuard', click: () => hooks.open() },
      ...(focusing
        ? [{
            label: '结束专注模式',
            click: () => void stopFocus().then(() => { applyBackgroundSettings(); hooks.focusChanged(); })
          }]
        : []),
      { type: 'separator' },
      { label: '退出', click: () => app.quit() }
    ])
  );
}

function notify(key: string, title: string, body: string, page?: string): void {
  const last = notified.get(key);
  // The low-disk reminder keeps its own, longer-lived record of when it last spoke.
  if (key !== 'low_space' && last && Date.now() - last < QUIET_FOR_MS) return;
  notified.set(key, Date.now());
  if (!Notification.isSupported()) return;
  const n = new Notification({ title, body, icon: hooks.iconPath });
  n.on('click', () => hooks.open(page));
  n.show();
}

/** Free space costs nothing to read, so it is looked at on every pass. */
function remindIfLowSpace(): void {
  const drive = systemDrive();
  if (!drive || !shouldRemind(drive.freeGb, drive.totalGb, lastReminded(), Date.now())) return;
  if (!Notification.isSupported()) return;
  saveReminded({ at: Date.now(), freeGb: drive.freeGb });
  notify('low_space', `C 盘只剩 ${drive.freeGb} GB`, '空间太少会拖慢电脑、装不上系统更新。点这里去垃圾清理。', 'clean');
}

export async function autoCleanIfDue(): Promise<void> {
  const cfg = loadUserConfig();
  if (!cfg.autoCleanWeekly) return;
  if (cfg.lastAutoCleanAt && Date.now() - Date.parse(cfg.lastAutoCleanAt) < WEEK_MS) return;
  // Written first, so a second timer firing during the clean does not start another one.
  saveUserConfig({ ...cfg, lastAutoCleanAt: new Date().toISOString() });
  const res = await runSafeDailyClean();
  if (res.deletedFiles > 0) notify('autoclean', '每周清理已完成', res.message);
}

/** A much lighter pass than a full check: one short process sample and the blocked programs. */
async function runGuardCheck(): Promise<void> {
  if (checking) return;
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
  $path = ($g.Group | Where-Object { $_.Path } | Select-Object -First 1).Path
  Write-Output ("P|{0}|{1}|{2}|{3}" -f $g.Name, [math]::Round($d / 3.0 * 100.0, 0), [int]$h, $path)
}
${services.length ? `Get-Service -Name ${services.map(psq).join(',')} | Where-Object { $_.Status -eq 'Running' } | ForEach-Object { Write-Output ('S|' + $_.Name) }` : ''}
`, 30000);

    const procs = res.stdout.split(/\r?\n/).filter((l) => l.startsWith('P|')).map((l) => {
      const [, name, cpu, handles, exe] = l.split('|');
      return { name, cpu: Number(cpu), handles: Number(handles), exe: (exe || '').toLowerCase() };
    });
    const running = new Set(res.stdout.split(/\r?\n/).filter((l) => l.startsWith('S|')).map((l) => l.slice(2).toLowerCase()));
    const whitelist = new Set(cfg.whitelistProcesses.map((w) => w.toLowerCase()));

    const hot = new Set<string>();
    for (const p of procs) {
      const name = p.name.toLowerCase();
      if (whitelist.has(name) || ['idle', 'powershell', 'wmiprvse', 'iguard'].includes(name)) continue;
      if (p.cpu >= cfg.cpuSpikeThresholdPct || p.handles >= cfg.handleLeakThreshold) {
        hot.add(name);
        if (lastHot.has(name)) notify(`hot_${name}`, `${p.name} 持续占用过高`, '打开 iGuard 查看并处理');
      }
    }
    lastHot = hot;

    for (const def of blocked) {
      const prefix = def.folder ? `${def.folder.toLowerCase()}\\` : null;
      const back =
        procs.some((p) => (prefix ? p.exe.startsWith(prefix) : def.processNames.some((n) => n.toLowerCase() === p.name.toLowerCase()))) ||
        def.serviceNames.some((s) => s !== 'LightingService' && running.has(s.toLowerCase()));
      if (back) notify(`back_${def.key}`, '已拦住的程序又在运行', def.label);
    }
  } finally {
    checking = false;
  }
}
