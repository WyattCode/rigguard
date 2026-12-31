/**
 * Junk cleaning. The only places that may be deleted from are the ones listed in junkRules();
 * callers pass rule ids, never paths. Product rules: docs/垃圾清理.md.
 */
import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { getDataDir } from './config';
import { runPsReadOnly } from './powershell';
import { writeFileAtomic } from './pathSafety';
import type { DailyCleanResult, JunkGroup, JunkItem, JunkLog, JunkReport, JunkResult, JunkStep, SpaceEntry } from './types';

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
  /** Also cleaned with nobody watching: the weekly run and the search command. */
  unattended: boolean;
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
  // Compare canonical paths on both sides: a protected folder reached through a junction must still
  // match after the candidate root has been resolved through the same kind of link.
  const canon = (p: string) => norm(resolved(p));
  const systemInside = [
    d.windows,
    d.programData,
    process.env.ProgramFiles,
    process.env['ProgramFiles(x86)'],
    process.env.ProgramW6432
  ].filter((p): p is string => Boolean(p)).map(canon);
  const whole = [d.home, d.localAppData, d.appData, d.windows, d.programData, ...systemInside].map(canon);
  const own = [
    ...OWN_FOLDERS.map((name) => canon(path.join(d.home, name))),
    canon(path.join(d.localAppData, 'Programs')),
    ...systemInside
  ];
  return (realPath) => {
    const r = norm(realPath);
    const root = norm(path.parse(realPath).root);
    const extendedRoot = /^\\\\\?\\(?:unc\\[^\\]+\\[^\\]+|[a-z]:|volume\{[^}]+\})$/i.test(r);
    return r.length <= 2 || r === root || extendedRoot || whole.some((w) => within(w, r)) || own.some((o) => within(r, o));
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

/** Top-level temp folders left alone: tools that keep work there, and chat apps (their files cannot be got back). */
const GUARDED_RE = /gemini|antigravity|claude|codex|rigguard|iguard|isweep|wechat|weixin|xwechat|wxwork|tencent|qq|dingtalk|feishu|lark/i;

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
  const home = (...p: string[]) => path.join(d.home, ...p);

  const leftover = (id: string, name: string, description: string, roots: string[], more: Partial<JunkRule> = {}): JunkRule => ({
    id,
    group: 'leftover',
    name,
    description,
    consequence: '删除后无影响。',
    unattended: true,
    minAgeHours: 0,
    roots,
    ...more
  });
  const cache = (id: string, name: string, description: string, consequence: string, roots: string[], more: Partial<JunkRule> = {}): JunkRule => ({
    id,
    group: 'cache',
    name,
    description,
    consequence,
    unattended: false,
    minAgeHours: 0,
    roots,
    ...more
  });
  const browser = (id: string, name: string, roots: string[]) =>
    cache(id, name, '网页图片和脚本，不包括 Cookie、密码和历史记录。', '首次打开网页时加载较慢。', roots);
  const dev = (id: string, name: string, roots: string[]) => cache(id, name, '开发工具下载的依赖包。', '下次使用时需重新下载。', roots);

  const rules: JunkRule[] = [
    leftover('user_temp', '临时文件', '安装和运行程序时产生的文件，保留最近 24 小时内的。', [d.temp], { minAgeHours: 24, guarded: true }),
    leftover('crash_dumps', '程序崩溃记录', '程序崩溃时生成的内存转储文件。', [local('CrashDumps')]),
    leftover('user_wer', 'Windows 错误报告', '等待发送或已发送的错误记录。', [local('Microsoft', 'Windows', 'WER')]),
    browser('chrome', 'Chrome 缓存', chromiumCaches(local('Google', 'Chrome', 'User Data'))),
    browser('edge', 'Edge 缓存', chromiumCaches(local('Microsoft', 'Edge', 'User Data'))),
    browser('firefox', 'Firefox 缓存', subfolders(local('Mozilla', 'Firefox', 'Profiles')).map((p) => path.join(p, 'cache2'))),
    cache('shaders', '显卡着色器缓存', '显卡为游戏和软件编译的着色器。', '首次进入游戏时可能短暂卡顿。', [
      local('NVIDIA', 'DXCache'),
      local('NVIDIA', 'GLCache'),
      local('AMD', 'DxCache'),
      local('AMD', 'DxcCache'),
      local('AMD', 'GLCache'),
      local('D3DSCache')
    ]),
    cache('thumbnails', '缩略图缓存', '文件夹中图片和视频的预览图。', '首次打开图片较多的文件夹时加载较慢。', [local('Microsoft', 'Windows', 'Explorer')], {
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
      description: '所有磁盘上已删除的文件。',
      consequence: '清空后无法还原。',
      unattended: false,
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
 * Links and junctions at or below a root are never followed, so nothing outside the root can be reached.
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
      if (isDenied(e)) tally.denied = true;
      return false;
    }
    let empty = true;
    const files: string[] = [];
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        empty = false;
        continue;
      }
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

  const rootPath = path.resolve(root);
  let st: fs.Stats;
  try {
    // A moved temp folder on a real directory is fine; a root link can point into personal data.
    st = await fs.promises.lstat(rootPath);
  } catch (e) {
    if (isDenied(e)) tally.denied = true;
    return;
  }
  if (st.isSymbolicLink() || rule.refuse?.(resolved(rootPath))) return;
  // Rules clean folders, never loose files: a root that is a regular file (for example a redirected
  // TEMP variable pointing at one) is refused instead of being unlinked.
  if (!st.isDirectory()) return;
  await folder(rootPath, 0);
}

let currentSidPromise: Promise<string> | undefined;

/** The account folder is a security boundary: never fall back to enumerating every account. */
function currentUserSid(): Promise<string> {
  if (!currentSidPromise) {
    currentSidPromise = (async () => {
      const res = await runPsReadOnly(`$ErrorActionPreference = 'Stop'
[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value`);
      if (res.exitCode !== 0) throw new Error(res.stderr.trim() || `读取当前用户 SID 失败，退出代码 ${res.exitCode}`);
      const sid = res.stdout.trim();
      if (!/^S-1-(?:0|[1-9]\d*)(?:-(?:0|[1-9]\d*)){1,15}$/.test(sid)) throw new Error('PowerShell 返回了无效的当前用户 SID');
      return sid;
    })().catch((e) => {
      currentSidPromise = undefined;
      throw e;
    });
  }
  return currentSidPromise;
}

/** Only the deleted items in the current account; links are never followed. */
async function sweepRecycleBin(roots: string[], deadline: number, tally: Tally): Promise<Tally> {
  const expired = () => {
    if (Date.now() < deadline) return false;
    tally.partial = true;
    return true;
  };
  const readFailed = (e: unknown) => {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    if (isDenied(e)) tally.denied = true;
    else tally.partial = true;
  };

  async function folder(dir: string, account = false): Promise<void> {
    if (expired()) return;
    let entries: fs.Dirent[];
    try {
      entries = await fs.promises.readdir(dir, { withFileTypes: true });
    } catch (e) {
      readFailed(e);
      return;
    }
    if (expired()) return;
    for (const entry of entries) {
      if (expired()) return;
      if (account && !entry.name.startsWith('$R')) continue;
      const full = path.join(dir, entry.name);
      let st: fs.Stats;
      try {
        st = await fs.promises.lstat(full);
      } catch (e) {
        readFailed(e);
        continue;
      }
      if (expired()) return;
      if (st.isSymbolicLink()) continue;
      if (st.isFile()) {
        tally.files++;
        tally.bytes += st.size;
      } else if (st.isDirectory()) await folder(full);
    }
  }

  if (expired()) return tally;
  const sid = await currentUserSid();
  if (expired()) return tally;
  for (const root of roots) {
    if (expired()) break;
    await folder(path.join(root, sid), true);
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

/** Installers left in Downloads. Listed for the person to decide on; iSweep never deletes them. */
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

export interface CleanDeps {
  rules?: JunkRule[];
  /** Where each chosen rule stands, several times a second while cleaning. */
  onProgress?: (steps: JunkStep[]) => void;
  emptyRecycleBin?: () => Promise<boolean>;
}

const emptyRecycleBin = async () => {
  const res = await runPsReadOnly(`$ErrorActionPreference = 'Stop'
try { Clear-RecycleBin -Force; Write-Output 'RG_BIN=ok' } catch { Write-Output ('RG_BIN=failed ' + $_.Exception.Message) }`, 120000);
  return res.stdout.includes('RG_BIN=ok');
};

/**
 * Deletes what the chosen rules cover. Ids that are not rules are ignored. Nothing here asks Windows for
 * permission: cleaning never puts a window in front of the person.
 */
export async function cleanJunk(ids: string[], deps: CleanDeps = {}): Promise<JunkResult> {
  const rules = (deps.rules ?? junkRules()).filter((r) => ids.includes(r.id));
  const result: JunkResult = { freedMb: 0, deletedFiles: 0, skippedFiles: 0, denied: [], failed: [], stuck: [], tried: rules.map((r) => r.id) };
  const tallies = rules.map(emptyTally);
  const states: JunkStep['state'][] = rules.map(() => 'waiting');
  const report = () => deps.onProgress?.(rules.map((r, i) => ({ id: r.id, state: states[i], files: tallies[i].files, freedMb: mb(tallies[i].bytes), skipped: tallies[i].skipped })));
  const timer = deps.onProgress && setInterval(report, REPORT_MS);

  try {
    for (const [i, rule] of rules.entries()) {
      const tally = tallies[i];
      states[i] = 'running';
      report();
      try {
        if (rule.group === 'recycle') {
          const before = await measureRule(rule, 60000);
          tally.denied ||= before.denied;
          tally.partial ||= before.partial;
          tally.skipped += before.skipped;
          await (deps.emptyRecycleBin ?? emptyRecycleBin)();
          const after = await measureRule(rule, 60000);
          tally.denied ||= after.denied;
          tally.partial ||= after.partial;
          tally.skipped += after.skipped;
          const incomplete = before.denied || before.partial || before.skipped > 0 || after.denied || after.partial || after.skipped > 0;
          // A partial after reading is not an empty bin: never publish its zero as deleted data.
          tally.bytes = incomplete ? 0 : Math.max(0, before.bytes - after.bytes);
          tally.files = incomplete ? 0 : Math.max(0, before.files - after.files);
          // Clear-RecycleBin can report an error after emptying, so what is left decides.
          if (incomplete || after.files > 0) result.failed.push(rule.name);
        } else {
          for (const root of rule.roots) await sweep(rule, root, tally, true, Infinity);
        }
      } catch {
        result.failed.push(rule.name);
      }
      states[i] = 'done';
      report();
    }
  } finally {
    clearInterval(timer);
  }

  result.freedMb = mb(tallies.reduce((a, t) => a + t.bytes, 0));
  result.deletedFiles = tallies.reduce((a, t) => a + t.files, 0);
  result.skippedFiles = tallies.reduce((a, t) => a + t.skipped, 0);
  result.denied = rules.filter((_, i) => tallies[i].denied).map((r) => r.name);
  result.stuck = rules.filter((_, i) => tallies[i].files === 0 && tallies[i].skipped > 0).map((r) => r.id);
  return result;
}

const logFile = () => path.join(getDataDir(), 'junk-log.json');

export function loadJunkLog(): JunkLog | null {
  try {
    const log = JSON.parse(fs.readFileSync(logFile(), 'utf8')) as Partial<JunkLog>;
    if (
      typeof log.lastAt !== 'string' ||
      Number.isNaN(Date.parse(log.lastAt)) ||
      typeof log.lastFreedMb !== 'number' ||
      !Number.isFinite(log.lastFreedMb) ||
      typeof log.totalFreedMb !== 'number' ||
      !Number.isFinite(log.totalFreedMb)
    ) {
      return null;
    }
    const stuck = Array.isArray(log.stuck) ? log.stuck.filter((id): id is string => typeof id === 'string') : undefined;
    return { lastAt: log.lastAt, lastFreedMb: log.lastFreedMb, totalFreedMb: log.totalFreedMb, ...(stuck ? { stuck } : {}) };
  } catch {
    return null;
  }
}

export function recordClean({ freedMb, stuck, tried }: JunkResult): void {
  const old = loadJunkLog();
  if (freedMb <= 0 && !old && stuck.length === 0) return;
  const log: JunkLog = {
    lastAt: freedMb > 0 || !old ? new Date().toISOString() : old.lastAt,
    lastFreedMb: freedMb > 0 || !old ? freedMb : old.lastFreedMb,
    totalFreedMb: Math.round(((old?.totalFreedMb ?? 0) + freedMb) * 10) / 10,
    // What this clean did not touch keeps what was known about it.
    stuck: [...(old?.stuck ?? []).filter((id) => !tried.includes(id)), ...stuck]
  };
  try {
    writeFileAtomic(logFile(), JSON.stringify(log, null, 2));
  } catch {
    // Only shown on the page; losing it costs nothing.
  }
}

const BROWSERS: [rule: string, exe: string, name: string][] = [
  ['chrome', 'chrome.exe', 'Chrome'],
  ['edge', 'msedge.exe', 'Edge'],
  ['firefox', 'firefox.exe', 'Firefox']
];

/** Browsers running now, by the rule that cleans them: they hold on to part of their cache. */
function openBrowsers(): Promise<Map<string, string>> {
  return new Promise((resolve) => {
    const tasklist = path.join(process.env.SystemRoot || process.env.windir || 'C:\\Windows', 'System32', 'tasklist.exe');
    execFile(tasklist, ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 8000, maxBuffer: 4 * 1024 * 1024 }, (_err, stdout) => {
      const list = (stdout || '').toLowerCase();
      resolve(new Map(BROWSERS.filter(([, exe]) => list.includes(`"${exe}"`)).map(([rule, , name]) => [rule, name])));
    });
  });
}

export async function junkReport(onProgress?: (items: JunkItem[]) => void): Promise<JunkReport> {
  const [measured, installers, open] = await Promise.all([measureJunk(junkRules(), 15000, onProgress), oldInstallers(), openBrowsers()]);
  const log = loadJunkLog();
  const items = measured.map((i) => ({ ...i, openApp: open.get(i.id), stuck: log?.stuck?.includes(i.id) }));
  let cFreeGb: number | null = null;
  try {
    const s = await fs.promises.statfs(`${process.env.SystemDrive || 'C:'}\\`);
    cFreeGb = Math.round((s.bavail * s.bsize) / 1024 ** 3);
  } catch {
    // shown without it
  }
  return { items, installers, cFreeGb, log };
}

/** The leftovers: what the home page, the search command and the weekly run clean without being asked about each. */
export const defaultJunk = (rules: JunkRule[] = junkRules()) => rules.filter((r) => r.unattended);

export async function runSafeDailyClean(): Promise<DailyCleanResult> {
  const res = await cleanJunk(defaultJunk().map((r) => r.id));
  recordClean(res);
  const incomplete = res.failed.length > 0 || res.denied.length > 0 || res.skippedFiles > 0;
  const details = [
    res.failed.length > 0 ? `失败：${res.failed.join('、')}` : '',
    res.denied.length > 0 ? `无访问权限：${res.denied.join('、')}` : '',
    res.skippedFiles > 0 ? `${res.skippedFiles} 个文件被占用或无法删除` : ''
  ].filter(Boolean).join('；');
  return {
    success: !incomplete,
    deletedFiles: res.deletedFiles,
    freedMb: res.freedMb,
    message: incomplete
      ? `清理未完全完成（${details}）`
      : res.deletedFiles > 0
        ? `已清理 ${res.deletedFiles} 个文件，释放 ${res.freedMb} MB`
        : '没有可清理的文件'
  };
}
