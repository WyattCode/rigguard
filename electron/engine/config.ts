import fs from 'fs';
import path from 'path';
import os from 'os';
import { UserConfig } from './types';
import { backupCorruptFile, writeFileAtomic } from './pathSafety';

/** An entry under an Explorer\StartupApproved key, the switch Task Manager itself uses. */
export interface StartupRef {
  hive: 'HKCU' | 'HKLM';
  sub: 'Run' | 'Run32' | 'StartupFolder';
  name: string;
}

function dataDirPath(): string {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  return path.join(appData, 'iSweep');
}

export function getDataDir(): string {
  const dir = dataDirPath();
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getSnapshotsDir(): string {
  const dir = path.join(getDataDir(), 'snapshots');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export function getRuntimeDir(): string {
  const dir = path.join(getDataDir(), 'runtime');
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

export const DEFAULT_CONFIG: UserConfig = {
  whitelistProcesses: [
    'GameViewer',
    'RazerAppEngine',
    'NVIDIA Broadcast',
    'oink',
    'wetype_server',
    'chrome',
    'msedge',
    'firefox',
    'claude',
    'ChatGPT',
    'Antigravity',
    'Qoder',
    'Code',
    'explorer',
    'dwm',
    'svchost',
    'System',
    'MsMpEng',
    'language_server',
    'iSweep',
    'electron'
  ],
  handleLeakThreshold: 15000,
  // Of one core. Less than half a core is ordinary work, not something to raise an alert about.
  cpuSpikeThresholdPct: 50,
  guardEnabled: false,
  launchAtLogin: false,
  autoCleanWeekly: false,
  lastAutoCleanAt: '',
  focusList: [],
  blockedKeys: [],
  autoUpdate: true,
  keptKeys: [],
  ignored: []
};

const strings = (v: unknown): string[] | null =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : null;

type JsonRead = { kind: 'missing' } | { kind: 'corrupt' } | { kind: 'ok'; value: unknown };
const isObjectRoot = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

function readJson(file: string): JsonRead {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { kind: 'missing' };
    throw e;
  }
  try {
    return { kind: 'ok', value: JSON.parse(text) as unknown };
  } catch {
    return { kind: 'corrupt' };
  }
}

function backupCorruptJson(file: string, valid: (value: unknown) => boolean): void {
  const current = readJson(file);
  if (current.kind === 'missing') return;
  if (current.kind === 'corrupt' || !valid(current.value)) backupCorruptFile(file);
}

function readUserConfig(writeDefault: boolean): UserConfig {
  const cfgPath = path.join(writeDefault ? getDataDir() : dataDirPath(), 'config.json');
  let current: JsonRead;
  try {
    current = readJson(cfgPath);
  } catch (e) {
    // A peek never repairs or creates anything. A normal load must not overwrite an unreadable file.
    if (writeDefault) throw e;
    return { ...DEFAULT_CONFIG };
  }
  if (current.kind === 'missing') {
    if (writeDefault) saveUserConfig(DEFAULT_CONFIG);
    return { ...DEFAULT_CONFIG };
  }
  if (current.kind === 'corrupt' || !isObjectRoot(current.value)) {
    if (writeDefault) saveUserConfig(DEFAULT_CONFIG);
    return { ...DEFAULT_CONFIG };
  }
  const parsed = current.value as Partial<UserConfig>;
  const whitelist = strings(parsed.whitelistProcesses) ?? DEFAULT_CONFIG.whitelistProcesses;
  return {
    // A list saved as RigGuard or iGuard must keep protecting the app under its new name. Renaming the
    // entry (rather than adding one) leaves the user free to remove it afterwards.
    whitelistProcesses: [...new Set(whitelist.map((name) => (name === 'RigGuard' || name === 'iGuard' ? 'iSweep' : name)))],
    handleLeakThreshold:
      typeof parsed.handleLeakThreshold === 'number' && Number.isFinite(parsed.handleLeakThreshold) && parsed.handleLeakThreshold >= 100
        ? Math.trunc(parsed.handleLeakThreshold)
        : DEFAULT_CONFIG.handleLeakThreshold,
    // 12 was the default up to 1.13.0 and could not be changed in the app, so a saved 12 is not a choice.
    cpuSpikeThresholdPct:
      typeof parsed.cpuSpikeThresholdPct === 'number' &&
      Number.isFinite(parsed.cpuSpikeThresholdPct) &&
      parsed.cpuSpikeThresholdPct > 0 &&
      parsed.cpuSpikeThresholdPct !== 12
        ? Math.min(1000, parsed.cpuSpikeThresholdPct)
        : DEFAULT_CONFIG.cpuSpikeThresholdPct,
    guardEnabled: parsed.guardEnabled === true,
    launchAtLogin: parsed.launchAtLogin === true,
    autoCleanWeekly: parsed.autoCleanWeekly === true,
    lastAutoCleanAt:
      typeof parsed.lastAutoCleanAt === 'string' && !Number.isNaN(Date.parse(parsed.lastAutoCleanAt)) ? parsed.lastAutoCleanAt : '',
    focusList: strings(parsed.focusList) ?? [],
    // A config written before this field existed belongs to someone who has been relying on the
    // built-in targets being watched, so keep watching them. New installs start with none.
    blockedKeys: strings(parsed.blockedKeys) ?? SEALED_TARGET_DEFS.map((t) => t.key),
    autoUpdate: parsed.autoUpdate !== false,
    keptKeys: strings(parsed.keptKeys) ?? [],
    ignored: Array.isArray(parsed.ignored)
      ? parsed.ignored.filter((i) => typeof i?.key === 'string' && typeof i?.name === 'string')
      : []
  };
}

export function loadUserConfig(): UserConfig { return readUserConfig(true); }
/** Read for a confirmation prompt without creating or repairing the config file. */
export function peekUserConfig(): UserConfig { return readUserConfig(false); }

const HEX_RE = /^([0-9a-fA-F]{2})+$/;
const UWP_PATH_RE =
  /^HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\[^\\]+\\[^\\]+$/i;
const cleanText = (v: unknown, max = 1024): string | null => (typeof v === 'string' && v.length > 0 && v.length <= max ? v : null);
const cleanTextList = (v: unknown, max = 512): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= max) : [];
const optionalTextList = (v: unknown, max = 512): string[] | undefined => (Array.isArray(v) ? cleanTextList(v, max) : undefined);
// Service, process and registry names are passed to PowerShell cmdlets that accept wildcards.
const safeName = (value: string) => !/[*?\[\]\x00-\x1f]/.test(value);
const cleanNameList = (v: unknown, max = 512): string[] => cleanTextList(v, max).filter(safeName);

function cleanFolder(v: unknown): string | undefined {
  const folder = cleanText(v, 1024);
  if (!folder) return undefined;
  const normalized = folder.replace(/[\\]+$/, '');
  if (!/^[a-z]:\\[^\\]+\\[^\\]+(?:\\[^\\]+)*$/i.test(normalized)) return undefined;
  if (/^[a-z]:\\windows(?:\\|$)/i.test(normalized)) return undefined;
  if (/^[a-z]:\\users\\[^\\]+$/i.test(normalized)) return undefined;
  return normalized;
}

function cleanStartupRef(v: unknown): StartupRef | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const rec = v as { hive?: unknown; sub?: unknown; name?: unknown };
  const hive = rec.hive === 'HKCU' || rec.hive === 'HKLM' ? rec.hive : null;
  const sub = rec.sub === 'Run' || rec.sub === 'Run32' || rec.sub === 'StartupFolder' ? rec.sub : null;
  const name = cleanText(rec.name, 512);
  return hive && sub && name && safeName(name) ? { hive, sub, name } : null;
}

/** A target definition can come from a file the user's account can edit; keep only known fields and safe values. */
export function cleanTarget(v: unknown): SealedTargetDef | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null;
  const rec = v as {
    key?: unknown;
    label?: unknown;
    category?: unknown;
    processNames?: unknown;
    serviceNames?: unknown;
    serviceMode?: unknown;
    taskFilters?: unknown;
    startupRunNames?: unknown;
    uwpPaths?: unknown;
    folder?: unknown;
    startupRefs?: unknown;
    startupPrevHex?: unknown;
    sideEffect?: unknown;
    brief?: unknown;
    rollbackHint?: unknown;
  };
  const key = cleanText(rec.key, 128);
  if (!key || !/^[A-Za-z0-9_.:-]+$/.test(key)) return null;
  const label = cleanText(rec.label, 200) ?? key;
  const category = cleanText(rec.category, 100) ?? '扫描发现';
  const processNames = cleanNameList(rec.processNames, 256);
  const serviceNames = cleanNameList(rec.serviceNames, 256);
  // Custom targets are user-editable: never let them broaden an elevated task operation with wildcards.
  // Reviewed built-in definitions keep their explicit wildcards.
  const taskFilters = cleanTextList(rec.taskFilters, 512).filter(safeName).map((tf) => (tf.startsWith('\\') || !tf.includes('\\') ? tf : `\\${tf}`));
  const startupRunNames = optionalTextList(rec.startupRunNames, 512)?.filter(safeName);
  const rawUwpPaths = optionalTextList(rec.uwpPaths, 1024);
  const uwpPaths = rawUwpPaths?.filter((p) => safeName(p) && UWP_PATH_RE.test(p));
  const folder = cleanFolder(rec.folder);
  const startupRefs = Array.isArray(rec.startupRefs)
    ? rec.startupRefs.map(cleanStartupRef).filter((r): r is StartupRef => Boolean(r))
    : undefined;
  const startupPrevHex: Record<string, string> = {};
  if (typeof rec.startupPrevHex === 'object' && rec.startupPrevHex !== null && !Array.isArray(rec.startupPrevHex)) {
    for (const [name, hex] of Object.entries(rec.startupPrevHex as Record<string, unknown>)) {
      if (name.length > 0 && name.length <= 512 && typeof hex === 'string' && HEX_RE.test(hex)) startupPrevHex[name] = hex;
    }
  }
  const brief = cleanText(rec.brief, 500) ?? undefined;
  return {
    key,
    label,
    category,
    processNames,
    serviceNames,
    // Never interpolate a value from the file into an elevated script: only these two are allowed.
    serviceMode: rec.serviceMode === 'Disabled' ? 'Disabled' : 'Manual',
    taskFilters,
    ...(startupRunNames && startupRunNames.length > 0 ? { startupRunNames } : {}),
    ...(uwpPaths && uwpPaths.length > 0 ? { uwpPaths } : {}),
    ...(folder ? { folder } : {}),
    ...(startupRefs && startupRefs.length > 0 ? { startupRefs } : {}),
    ...(Object.keys(startupPrevHex).length > 0 ? { startupPrevHex } : {}),
    sideEffect: cleanText(rec.sideEffect, 2000) ?? '',
    ...(brief ? { brief } : {}),
    rollbackHint: cleanText(rec.rollbackHint, 2000) ?? '可在“更改记录”中恢复。'
  };
}

interface CustomTargetsRead {
  list: SealedTargetDef[];
  corrupt: boolean;
}

function readCustomTargets(targetsPath: string): CustomTargetsRead {
  const current = readJson(targetsPath);
  if (current.kind === 'missing') return { list: [], corrupt: false };
  if (current.kind === 'corrupt' || !Array.isArray(current.value)) return { list: [], corrupt: true };
  const builtin = new Set(SEALED_TARGET_DEFS.map((t) => t.key));
  const seen = new Set<string>();
  const out: SealedTargetDef[] = [];
  let corrupt = false;
  for (const raw of current.value) {
    const target = cleanTarget(raw);
    if (!target) {
      corrupt = true;
      continue;
    }
    if (builtin.has(target.key) || seen.has(target.key)) continue;
    seen.add(target.key);
    out.push(target);
  }
  return { list: out, corrupt };
}

/** Blocked programs discovered on this machine, kept beside the built-in list. */
export function loadCustomTargets(): SealedTargetDef[] {
  try {
    return readCustomTargets(path.join(getDataDir(), 'targets.json')).list;
  } catch {
    return [];
  }
}

export function saveCustomTarget(def: SealedTargetDef): SealedTargetDef {
  const clean = cleanTarget(def);
  if (!clean) throw new Error('无效的目标定义');
  const targetsPath = path.join(getDataDir(), 'targets.json');
  const current = readCustomTargets(targetsPath);
  if (current.corrupt) backupCorruptFile(targetsPath);
  const list = current.list.filter((t) => t.key !== clean.key);
  list.push(clean);
  writeFileAtomic(targetsPath, JSON.stringify(list, null, 2));
  return clean;
}

export function allTargets(): SealedTargetDef[] {
  return [...SEALED_TARGET_DEFS, ...loadCustomTargets()];
}

export function findTarget(key: string): SealedTargetDef | undefined {
  return allTargets().find((t) => t.key === key);
}

export function setBlocked(key: string, blocked: boolean): void {
  const cfg = loadUserConfig();
  const next = cfg.blockedKeys.filter((k) => k !== key);
  if (blocked) next.push(key);
  saveUserConfig({ ...cfg, blockedKeys: next });
}

/** Remembers (or forgets) programs that must not be ticked in advance. */
export function setKept(keys: string[], kept: boolean): UserConfig {
  const cfg = loadUserConfig();
  const next = new Set(cfg.keptKeys);
  for (const key of keys) {
    if (!key) continue;
    if (kept) next.add(key);
    else next.delete(key);
  }
  return saveUserConfig({ ...cfg, keptKeys: [...next] });
}

export function setIgnored(key: string, name: string, ignored: boolean): UserConfig {
  const cfg = loadUserConfig();
  const next = cfg.ignored.filter((i) => i.key !== key);
  if (ignored && key) next.push({ key, name });
  return saveUserConfig({ ...cfg, ignored: next });
}

export function saveUserConfig(cfg: UserConfig): UserConfig {
  const cfgPath = path.join(getDataDir(), 'config.json');
  backupCorruptJson(cfgPath, isObjectRoot);
  writeFileAtomic(cfgPath, JSON.stringify(cfg, null, 2));
  return cfg;
}

/** Windows' standard Balanced power plan GUID used by tuning actions. */
export const BALANCED_PLAN_GUID = '381b4222-f694-41f0-9685-ff5bb260df2e';

/**
 * Remote access, input method, peripherals, fan and CPU scheduling. The pages promise these are left
 * alone, so ending, pausing and switching them off is refused everywhere.
 */
/** Also embedded verbatim into elevated PowerShell scripts, so both languages share one list. */
export const PROTECTED_PROGRAM_PATTERN = '^(gameviewer.*|wetype_server|razerappengine|razer .*(service|server).*|gamemanagerservice\\d*|nvidia broadcast|amd3dvcachesvc|asusfancontrolservice)$';
const PROTECTED_PROGRAM_RE = new RegExp(PROTECTED_PROGRAM_PATTERN, 'i');
export const isProtectedProgram = (name: string) => PROTECTED_PROGRAM_RE.test(name);

export interface SealedTargetDef {
  key: string;
  label: string;
  category: string;
  processNames: string[];
  serviceNames: string[];
  serviceMode: 'Disabled' | 'Manual';
  taskFilters: string[];
  startupRunNames?: string[];
  uwpPaths?: string[];
  /** Install folder of a discovered program; its processes are matched by path, not just name. */
  folder?: string;
  startupRefs?: StartupRef[];
  /** StartupApproved bytes as they were before blocking, by entry name. */
  startupPrevHex?: Record<string, string>;
  /** In full, for the details and the question before anything is changed. */
  sideEffect: string;
  /** The same in one line of a list. */
  brief?: string;
  rollbackHint: string;
}

export const SEALED_TARGET_DEFS: SealedTargetDef[] = [
  {
    key: 'asus_framework',
    label: '华硕 Armoury 灯效服务',
    category: '外设套件',
    processNames: ['asus_framework', 'ArmourySocketServer', 'ArmouryHtmlDebugServer', 'ArmourySwAgent', 'AcPowerNotification'],
    serviceNames: ['SONiXDDRService', 'LightingService'],
    serviceMode: 'Manual',
    taskFilters: ['\\ASUS\\ArmourySocketServer', '\\ASUS\\AcPowerNotification', '\\ASUS\\P508PowerAgent_sdk'],
    sideEffect: '禁用后不再控制内存和主板灯效，风扇温控不受影响。',
    brief: '禁用后内存和主板灯效失效，不影响风扇',
    rollbackHint: '可在“更改记录”中恢复。'
  },
  {
    key: 'asus_adu',
    label: '华硕 DriverHub',
    category: '外设套件',
    processNames: ['ADU', 'ASUS DriverHub'],
    serviceNames: [],
    serviceMode: 'Disabled',
    taskFilters: ['\\ASUS\\AsusDriverHub'],
    sideEffect: 'DriverHub 不再后台运行和推送驱动更新，风扇和已安装的驱动不受影响。',
    brief: '禁用后不再推送驱动更新，不影响已安装的驱动',
    rollbackHint: '可在“更改记录”中恢复。'
  },
  {
    key: 'onedrive',
    label: 'Microsoft OneDrive',
    category: '系统附带',
    processNames: ['OneDrive', 'OneDrive.Sync.Service', 'FileCoAuth'],
    serviceNames: ['OneDrive Updater Service'],
    serviceMode: 'Manual',
    taskFilters: ['OneDrive*'],
    startupRunNames: ['OneDrive'],
    sideEffect: 'OneDrive 不再开机启动和后台同步，本地文件不受影响。',
    brief: '禁用后不再后台同步，不影响本地文件',
    rollbackHint: '可在“更改记录”中恢复。'
  },
  {
    key: 'ccleaner',
    label: 'CCleaner 后台监控',
    category: '清理套件',
    processNames: ['CCleaner', 'CCleaner_service'],
    serviceNames: ['CCleaner7'],
    serviceMode: 'Disabled',
    taskFilters: ['\\Piriform\\*'],
    sideEffect: '仅关闭后台监控及其自动重启任务，不影响软件使用。',
    brief: '禁用后不影响软件使用',
    rollbackHint: '可在“更改记录”中恢复。'
  },
  {
    key: 'qiyi',
    label: '爱奇艺后台服务',
    category: '国内客户端',
    processNames: ['QiyiService'],
    serviceNames: ['QiyiService'],
    serviceMode: 'Manual',
    taskFilters: [],
    sideEffect: '关闭开机运行的服务，不影响手动打开爱奇艺。',
    brief: '禁用后不影响手动打开爱奇艺',
    rollbackHint: '可在“更改记录”中恢复。'
  },
  {
    key: 'androws',
    label: 'AndrowsSvr（已卸载软件的残留服务）',
    category: '系统残留',
    processNames: [],
    serviceNames: ['AndrowsSvr'],
    serviceMode: 'Disabled',
    taskFilters: [],
    sideEffect: '禁用该无效服务，系统日志不再记录相关错误。',
    brief: '禁用后系统日志不再记录相关错误',
    rollbackHint: '可在“更改记录”中恢复。'
  },
  {
    key: 'uwp_bloat',
    label: 'Teams 和 Codex 开机启动',
    category: '非必需自启',
    processNames: ['codex-computer-use', 'ms-teams'],
    serviceNames: [],
    serviceMode: 'Manual',
    taskFilters: ['\\SoftLanding\\*'],
    uwpPaths: [
      'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\MSTeams_8wekyb3d8bbwe\\TeamsTfwStartupTask',
      'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\OpenAI.Codex_2p2nqsd0c76g0\\App'
    ],
    sideEffect: '改为使用时手动打开。',
    rollbackHint: '可在“更改记录”或 Windows 启动应用设置中恢复。'
  }
];
