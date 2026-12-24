/**
 * Junk cleaning. The only places that may be deleted from are the ones listed in junkRules();
 * callers pass rule ids, never paths. Product rules: docs/垃圾清理.md.
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDataDir } from './config';
import { psq, runPsElevated, runPsReadOnly } from './powershell';
import type { DailyCleanResult, JunkGroup, JunkItem, JunkLog, JunkReport, JunkResult, SpaceEntry } from './types';

export interface JunkDirs {
  localAppData: string;
  appData: string;
  home: string;
  temp: string;
  windows: string;
  programData: string;
  /** Each drive's $Recycle.Bin. */
  recycleRoots: string[];
}

export function junkDirs(): JunkDirs {
  const home = os.homedir();
  const localAppData = process.env.LOCALAPPDATA || path.join(home, 'AppData', 'Local');
  return {
    localAppData,
    appData: process.env.APPDATA || path.join(home, 'AppData', 'Roaming'),
    home,
    temp: process.env.TEMP || path.join(localAppData, 'Temp'),
    windows: process.env.SystemRoot || 'C:\\Windows',
    programData: process.env.ProgramData || 'C:\\ProgramData',
    recycleRoots: 'CDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map((d) => `${d}:\\$Recycle.Bin`)
  };
}

export interface JunkRule {
  id: string;
  group: JunkGroup;
  name: string;
  description: string;
  consequence: string;
  requiresAdmin: boolean;
  defaultSelected: boolean;
  /** Files changed or created more recently than this stay. */
  minAgeHours: number;
  roots: string[];
  /** Only files with these names, directly inside a root. */
  only?: RegExp;
  /** Skip the folders at the top of a root that belong to apps which keep work there. */
  guarded?: boolean;
  /** True for a folder that must not be cleaned, given where it really is. */
  refuse?: (realPath: string) => boolean;
}

const OWN_FOLDERS = ['Documents', 'Desktop', 'Downloads', 'Pictures', 'Music', 'Videos', 'OneDrive'];

/**
 * Temp folders and caches can be moved by a setting or a link. Whatever it says, never clean a drive,
 * the user, system or app data folder (or anything above them), or anywhere inside a person's own folders.
 */
function refusal(d: JunkDirs): (realPath: string) => boolean {
  const norm = (p: string) => path.resolve(p).toLowerCase().replace(/\\+$/, '');
  const within = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep);
  const whole = [d.home, d.localAppData, d.appData, d.windows, d.programData].map(norm);
  const own = OWN_FOLDERS.map((name) => norm(path.join(d.home, name)));
  return (realPath) => {
    const r = norm(realPath);
    return r.length <= 2 || whole.some((w) => within(w, r)) || own.some((o) => within(r, o));
  };
}

const resolved = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    // Missing, or not readable without permission: judge it by its name.
    return p;
  }
};

const GUARDED = 'gemini|antigravity|claude|codex|rigguard|iguard';
const GUARDED_RE = new RegExp(GUARDED, 'i');

const subfolders = (dir: string, match?: RegExp): string[] => {
  try {
    return fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && (!match || match.test(e.name)))
      .map((e) => path.join(dir, e.name));
  } catch {
    return [];
  }
};

/** Cache folders of every profile. Cookies, passwords, history and offline site data are not among them. */
function chromiumCaches(userData: string): string[] {
  const profiles = subfolders(userData, /^(Default|Profile \d+)$/);
  return [
    ...profiles.flatMap((p) => ['Cache', 'Code Cache', 'GPUCache'].map((c) => path.join(p, c))),
    ...['ShaderCache', 'GrShaderCache'].map((c) => path.join(userData, c))
  ];
}

export function junkRules(d: JunkDirs = junkDirs()): JunkRule[] {
  const local = (...p: string[]) => path.join(d.localAppData, ...p);
  const win = (...p: string[]) => path.join(d.windows, ...p);
  const home = (...p: string[]) => path.join(d.home, ...p);

  const leftover = (id: string, name: string, description: string, roots: string[], more: Partial<JunkRule> = {}): JunkRule => ({
    id,
    group: 'leftover',
    name,
    description,
    consequence: '删掉没有影响。',
    requiresAdmin: false,
    defaultSelected: true,
    minAgeHours: 0,
    roots,
    ...more
  });
  const admin = (id: string, name: string, description: string, roots: string[], more: Partial<JunkRule> = {}) =>
    leftover(id, name, description, roots, { requiresAdmin: true, defaultSelected: false, ...more });
  const cache = (id: string, name: string, description: string, consequence: string, roots: string[], more: Partial<JunkRule> = {}): JunkRule => ({
    id,
    group: 'cache',
    name,
    description,
    consequence,
    requiresAdmin: false,
    defaultSelected: false,
    minAgeHours: 0,
    roots,
    ...more
  });
  const browser = (id: string, name: string, roots: string[]) =>
    cache(id, name, '网页图片和脚本。Cookie、密码和历史记录不动。', '网页第一次打开会慢一点。', roots);
  const dev = (id: string, name: string, roots: string[]) => cache(id, name, '开发工具下载过的包。', '下次用到要重新下载。', roots);

  const rules: JunkRule[] = [
    leftover('user_temp', '临时文件', '安装和运行程序时留下的文件，一天内的会保留。', [d.temp], { minAgeHours: 24, guarded: true }),
    leftover('crash_dumps', '程序崩溃记录', '程序崩溃时写下的内存记录。', [local('CrashDumps')]),
    leftover('user_wer', 'Windows 错误报告', '等待发送或已发送的错误记录。', [local('Microsoft', 'Windows', 'WER')]),
    admin('win_temp', '系统临时文件', '系统和安装程序留下的文件，一天内的会保留。', [win('Temp')], { minAgeHours: 24, guarded: true }),
    admin('wu_download', '系统更新安装包', '装过的 Windows 更新留下的文件。', [win('SoftwareDistribution', 'Download')], { minAgeHours: 24 }),
    admin('system_wer', '系统错误报告', '系统级的错误记录。', [path.join(d.programData, 'Microsoft', 'Windows', 'WER')]),
    admin('memory_dumps', '蓝屏记录', '蓝屏时写下的内存记录。', [win('Minidump'), win('MEMORY.DMP')], { consequence: '正在排查蓝屏的话先留着。' }),

    browser('chrome', 'Chrome 缓存', chromiumCaches(local('Google', 'Chrome', 'User Data'))),
    browser('edge', 'Edge 缓存', chromiumCaches(local('Microsoft', 'Edge', 'User Data'))),
    browser('firefox', 'Firefox 缓存', subfolders(local('Mozilla', 'Firefox', 'Profiles')).map((p) => path.join(p, 'cache2'))),
    cache('shaders', '显卡着色器缓存', '显卡为游戏和软件编译好的文件。', '游戏第一次进去会卡一阵。', [
      local('NVIDIA', 'DXCache'),
      local('NVIDIA', 'GLCache'),
      local('AMD', 'DxCache'),
      local('AMD', 'DxcCache'),
      local('AMD', 'GLCache'),
      local('D3DSCache')
    ]),
    cache('thumbnails', '缩略图缓存', '文件夹里的图片和视频预览。', '打开图片多的文件夹会慢一点。', [local('Microsoft', 'Windows', 'Explorer')], {
      only: /^(thumbcache|iconcache)_.*\.db$/i
    }),
    dev('npm', 'npm 缓存', [local('npm-cache', '_cacache')]),
    dev('pip', 'pip 缓存', [local('pip', 'cache')]),
    dev('uv', 'uv 缓存', [local('uv', 'cache')]),
    dev('yarn', 'Yarn 缓存', [local('Yarn', 'Cache')]),
    dev('nuget', 'NuGet 包', [home('.nuget', 'packages')]),
    dev('gradle', 'Gradle 缓存', [home('.gradle', 'caches')]),
    dev('cargo', 'Cargo 缓存', [home('.cargo', 'registry', 'cache'), home('.cargo', 'registry', 'src')]),
    dev('playwright', 'Playwright 浏览器', [local('ms-playwright')]),
    dev('electron', 'Electron 下载缓存', [local('electron', 'Cache'), local('electron-builder', 'Cache')]),

    {
      id: 'recycle_bin',
      group: 'recycle',
      name: '回收站',
      description: '你删掉的文件，全部磁盘。',
      consequence: '清空后不能再还原。',
      requiresAdmin: false,
      defaultSelected: false,
      minAgeHours: 0,
      roots: d.recycleRoots
    }
  ];
  const refuse = refusal(d);
  return rules.map((rule) => (rule.group === 'recycle' ? rule : { ...rule, refuse }));
}

const mb = (bytes: number) => Math.round((bytes / (1024 * 1024)) * 10) / 10;

interface Tally {
  files: number;
  bytes: number;
  /** Eligible files that could not be deleted, normally because something has them open. */
  skipped: number;
  denied: boolean;
  partial: boolean;
}

const emptyTally = (): Tally => ({ files: 0, bytes: 0, skipped: 0, denied: false, partial: false });
const isDenied = (e: unknown) => ['EPERM', 'EACCES'].includes((e as NodeJS.ErrnoException).code ?? '');
const newest = (st: fs.Stats) => Math.max(st.mtimeMs, st.birthtimeMs);

/**
 * Visits every file a rule covers; with remove, deletes them and the folders that end up empty.
 * Links and junctions below a root are never followed, so nothing outside the root can be reached.
 */
async function sweep(rule: JunkRule, root: string, tally: Tally, remove: boolean, deadline: number): Promise<void> {
  const cutoff = rule.minAgeHours > 0 ? Date.now() - rule.minAgeHours * 3600_000 : Infinity;

  async function file(full: string): Promise<boolean> {
    try {
      const st = await fs.promises.lstat(full);
      if (!st.isFile() || newest(st) > cutoff) return false;
      if (remove) await fs.promises.unlink(full);
      tally.files++;
      tally.bytes += st.size;
      return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return true;
      tally.skipped++;
      return false;
    }
  }

  /** True when nothing is left inside. */
  async function folder(dir: string, depth: number): Promise<boolean> {
    if (Date.now() > deadline) {
      tally.partial = true;
      return false;
    }
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      if (depth === 0 && isDenied(e)) tally.denied = true;
      return false;
    }
    let empty = true;
    const files: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (rule.guarded && depth === 0 && GUARDED_RE.test(entry.name)) empty = false;
      else if (rule.only) {
        if (entry.isFile() && rule.only.test(entry.name)) files.push(full);
        else empty = false;
      } else if (entry.isDirectory()) {
        // Read before the walk: deleting what is inside changes the folder's own time.
        const before = await fs.promises.lstat(full).catch(() => null);
        const childEmpty = await folder(full, depth + 1);
        if (remove && childEmpty && before && newest(before) <= cutoff) {
          try {
            await fs.promises.rmdir(full);
          } catch {
            empty = false;
          }
        } else empty = false;
      } else if (entry.isFile()) files.push(full);
      else empty = false;
    }
    for (let i = 0; i < files.length; i += 64) {
      const done = await Promise.all(files.slice(i, i + 64).map(file));
      if (done.includes(false)) empty = false;
    }
    return empty;
  }

  let st: fs.Stats;
  try {
    // A root may itself be a link: someone who moved their temp folder still wants it cleaned.
    st = await fs.promises.stat(root);
  } catch (e) {
    if (isDenied(e)) tally.denied = true;
    return;
  }
  if (rule.refuse?.(resolved(root))) return;
  if (st.isFile()) await file(root);
  else await folder(root, 0);
}

/** Only the deleted items themselves; each drive keeps one folder per account and we can read our own. */
async function sweepRecycleBin(roots: string[], deadline: number, tally: Tally): Promise<Tally> {
  const all: JunkRule = { id: 'recycle_bin', group: 'recycle', name: '', description: '', consequence: '', requiresAdmin: false, defaultSelected: false, minAgeHours: 0, roots: [] };
  for (const root of roots) {
    for (const account of subfolders(root)) {
      let names: string[];
      try {
        names = await fs.promises.readdir(account);
      } catch {
        continue;
      }
      for (const name of names) {
        if (!name.startsWith('$R')) continue;
        const full = path.join(account, name);
        // A deleted link counts for itself, not for what it points at.
        const st = await fs.promises.lstat(full).catch(() => null);
        if (st && !st.isSymbolicLink()) await sweep(all, full, tally, false, deadline);
      }
    }
  }
  return tally;
}

/** Counts into the tally as it goes, so a caller can read the figures while it runs. */
async function measureRule(rule: JunkRule, budgetMs: number, tally: Tally = emptyTally()): Promise<Tally> {
  const deadline = Date.now() + budgetMs;
  if (rule.group === 'recycle') return sweepRecycleBin(rule.roots, deadline, tally);
  for (const root of rule.roots) await sweep(rule, root, tally, false, deadline);
  return tally;
}

const toItem = (rule: JunkRule, t: Tally): JunkItem => ({
  id: rule.id,
  group: rule.group,
  name: rule.name,
  description: rule.description,
  consequence: rule.consequence,
  requiresAdmin: rule.requiresAdmin,
  defaultSelected: rule.defaultSelected,
  sizeMb: mb(t.bytes),
  fileCount: t.files,
  unknown: t.denied,
  partial: t.partial
});

/** How often the figures are reported while a measurement runs. */
const REPORT_MS = 120;

/** Read-only. */
export async function measureJunk(rules: JunkRule[] = junkRules(), budgetMs = 15000, onProgress?: (items: JunkItem[]) => void): Promise<JunkItem[]> {
  const tallies = rules.map(emptyTally);
  const running = rules.map(() => true);
  const now = () => rules.map((r, i) => ({ ...toItem(r, tallies[i]), measuring: running[i] }));
  onProgress?.(now());
  const timer = onProgress && setInterval(() => onProgress(now()), REPORT_MS);
  try {
    await Promise.all(
      rules.map(async (r, i) => {
        await measureRule(r, budgetMs, tallies[i]);
        running[i] = false;
      })
    );
  } finally {
    clearInterval(timer);
  }
  return now();
}

const INSTALLER_RE = /\.(exe|msi|msix|msixbundle|appx|iso)$/i;
const WEEK_MS = 7 * 24 * 3600_000;

/** Installers left in Downloads. Listed for the person to decide on; iGuard never deletes them. */
export async function oldInstallers(d: JunkDirs = junkDirs()): Promise<SpaceEntry[]> {
  const dir = path.join(d.home, 'Downloads');
  let entries: fs.Dirent[];
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: SpaceEntry[] = [];
  for (const e of entries) {
    if (!e.isFile() || !INSTALLER_RE.test(e.name)) continue;
    const full = path.join(dir, e.name);
    const st = await fs.promises.stat(full).catch(() => null);
    if (st && Date.now() - newest(st) > WEEK_MS) out.push({ path: full, name: e.name, sizeMb: mb(st.size) });
  }
  return out.sort((a, b) => b.sizeMb - a.sizeMb);
}

/** What the elevated script runs for one rule. It reports one RG_JUNK line with what it did. */
export function adminSnippet(rule: JunkRule): string {
  return [
    `$script:n = 0; $script:b = 0L; $script:s = 0; $cut = (Get-Date).AddHours(-${rule.minAgeHours})`,
    ...rule.roots.filter((root) => !rule.refuse?.(resolved(root))).map((root) => `Clear-RgJunk -Root ${psq(root)} -Guarded $${rule.guarded === true}`),
    `Write-Output ">>> RG_JUNK ${rule.id} $($script:n) $($script:b) $($script:s)"`
  ].join('\n');
}

export const ADMIN_JUNK_HELPER = `function Remove-RgFile($f) {
  if ($f.LastWriteTime -gt $cut -or $f.CreationTime -gt $cut) { return $false }
  try { $len = $f.Length; Remove-Item -LiteralPath $f.FullName -Force -ErrorAction Stop; $script:n++; $script:b += $len; return $true }
  catch { $script:s++; return $false }
}
function Clear-RgFolder($dir, $top, $guarded) {
  $empty = $true
  foreach ($it in @(Get-ChildItem -LiteralPath $dir -Force -ErrorAction SilentlyContinue)) {
    if ($guarded -and $top -and $it.Name -match '(?i)${GUARDED}') { $empty = $false; continue }
    if ($it.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { $empty = $false; continue }
    if ($it.PSIsContainer) {
      $old = $it.LastWriteTime -le $cut -and $it.CreationTime -le $cut
      if ((Clear-RgFolder $it.FullName $false $guarded) -and $old) {
        try { Remove-Item -LiteralPath $it.FullName -Force -ErrorAction Stop } catch { $empty = $false }
      } else { $empty = $false }
    } elseif (-not (Remove-RgFile $it)) { $empty = $false }
  }
  return $empty
}
function Clear-RgJunk($Root, $Guarded) {
  $item = Get-Item -LiteralPath $Root -Force -ErrorAction SilentlyContinue
  if ($null -eq $item) { return }
  if ($item.PSIsContainer) { [void](Clear-RgFolder $item.FullName $true $Guarded) } else { [void](Remove-RgFile $item) }
}`;

/** The wait covers the Windows prompt and the deleting; old update files can take minutes. */
const ADMIN_WAIT_MS = 10 * 60_000;

export interface CleanDeps {
  rules?: JunkRule[];
  onStart?: (id: string) => void;
  emptyRecycleBin?: () => Promise<boolean>;
  runElevated?: typeof runPsElevated;
}

const emptyRecycleBin = async () => {
  const res = await runPsReadOnly(`$ErrorActionPreference = 'Stop'
try { Clear-RecycleBin -Force; Write-Output 'RG_BIN=ok' } catch { Write-Output ('RG_BIN=failed ' + $_.Exception.Message) }`, 120000);
  return res.stdout.includes('RG_BIN=ok');
};

/** Deletes what the chosen rules cover. Ids that are not rules are ignored. */
export async function cleanJunk(ids: string[], deps: CleanDeps = {}): Promise<JunkResult> {
  const rules = (deps.rules ?? junkRules()).filter((r) => ids.includes(r.id));
  const result: JunkResult = { freedMb: 0, deletedFiles: 0, skippedFiles: 0, adminCancelled: false, failed: [] };
  let bytes = 0;

  for (const rule of rules.filter((r) => !r.requiresAdmin)) {
    deps.onStart?.(rule.id);
    if (rule.group === 'recycle') {
      const before = await measureRule(rule, 60000);
      const said = await (deps.emptyRecycleBin ?? emptyRecycleBin)();
      const after = await measureRule(rule, 60000);
      bytes += Math.max(0, before.bytes - after.bytes);
      result.deletedFiles += Math.max(0, before.files - after.files);
      // Clear-RecycleBin can report an error after emptying, so what is left decides.
      if (!said && after.files > 0) result.failed.push(rule.name);
      continue;
    }
    const tally = emptyTally();
    for (const root of rule.roots) await sweep(rule, root, tally, true, Infinity);
    bytes += tally.bytes;
    result.deletedFiles += tally.files;
    result.skippedFiles += tally.skipped;
  }

  // Everything that needs permission goes through one prompt.
  const elevated = rules.filter((r) => r.requiresAdmin);
  if (elevated.length > 0) {
    deps.onStart?.('admin');
    const run = await (deps.runElevated ?? runPsElevated)([ADMIN_JUNK_HELPER, ...elevated.map(adminSnippet)].join('\n\n'), 'iguard_junk', () => deps.onStart?.('approved'), ADMIN_WAIT_MS);
    if (run.uacCancelled) result.adminCancelled = true;
    else {
      const reported = new Set<string>();
      for (const [, id, n, b, s] of run.logOutput.matchAll(/>>> RG_JUNK (\w+) (\d+) (\d+) (\d+)/g)) {
        reported.add(id);
        result.deletedFiles += Number(n);
        bytes += Number(b);
        result.skippedFiles += Number(s);
      }
      result.failed.push(...elevated.filter((r) => !reported.has(r.id)).map((r) => r.name));
    }
  }

  result.freedMb = mb(bytes);
  return result;
}

const logFile = () => path.join(getDataDir(), 'junk-log.json');

export function loadJunkLog(): JunkLog | null {
  try {
    const log = JSON.parse(fs.readFileSync(logFile(), 'utf8')) as JunkLog;
    return typeof log.lastAt === 'string' && typeof log.lastFreedMb === 'number' && typeof log.totalFreedMb === 'number' ? log : null;
  } catch {
    return null;
  }
}

export function recordClean(freedMb: number): void {
  if (freedMb <= 0) return;
  const log: JunkLog = { lastAt: new Date().toISOString(), lastFreedMb: freedMb, totalFreedMb: Math.round(((loadJunkLog()?.totalFreedMb ?? 0) + freedMb) * 10) / 10 };
  try {
    fs.writeFileSync(logFile(), JSON.stringify(log, null, 2), 'utf8');
  } catch {
    // Only shown on the page; losing it costs nothing.
  }
}

export async function junkReport(onProgress?: (items: JunkItem[]) => void): Promise<JunkReport> {
  const [items, installers] = await Promise.all([measureJunk(junkRules(), 15000, onProgress), oldInstallers()]);
  let cFreeGb: number | null = null;
  try {
    const s = await fs.promises.statfs(`${process.env.SystemDrive || 'C:'}\\`);
    cFreeGb = Math.round((s.bavail * s.bsize) / 1024 ** 3);
  } catch {
    // shown without it
  }
  return { items, installers, cFreeGb, log: loadJunkLog() };
}

/** The leftovers that need no permission: what the one-click button, the check-up and the weekly run use. */
export const defaultJunk = (rules: JunkRule[] = junkRules()) => rules.filter((r) => r.defaultSelected && !r.requiresAdmin);

export async function runSafeDailyClean(): Promise<DailyCleanResult> {
  const res = await cleanJunk(defaultJunk().map((r) => r.id));
  recordClean(res.freedMb);
  return {
    success: true,
    deletedFiles: res.deletedFiles,
    freedMb: res.freedMb,
    message: res.deletedFiles > 0 ? `清理了 ${res.deletedFiles} 个文件，释放 ${res.freedMb} MB` : '没有可清理的残留文件'
  };
}
