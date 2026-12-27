import fs from 'fs';
import path from 'path';
import os from 'os';
import { UserConfig } from './types';

/** An entry under an Explorer\StartupApproved key, the switch Task Manager itself uses. */
export interface StartupRef {
  hive: 'HKCU' | 'HKLM';
  sub: 'Run' | 'Run32' | 'StartupFolder';
  name: string;
}

export function getDataDir(): string {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const dir = path.join(appData, 'iSweep');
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

const strings = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : null);

export function loadUserConfig(): UserConfig {
  const cfgPath = path.join(getDataDir(), 'config.json');
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<UserConfig>;
      const whitelist = Array.isArray(parsed.whitelistProcesses)
        ? parsed.whitelistProcesses
        : DEFAULT_CONFIG.whitelistProcesses;
      return {
        // A list saved as RigGuard or iGuard must keep protecting the app under its new name. Renaming the
        // entry (rather than adding one) leaves the user free to remove it afterwards.
        whitelistProcesses: [...new Set(whitelist.map((name) => (name === 'RigGuard' || name === 'iGuard' ? 'iSweep' : name)))],
        handleLeakThreshold:
          typeof parsed.handleLeakThreshold === 'number'
            ? parsed.handleLeakThreshold
            : DEFAULT_CONFIG.handleLeakThreshold,
        // 12 was the default up to 1.13.0 and could not be changed in the app, so a saved 12 is not a choice.
        cpuSpikeThresholdPct:
          typeof parsed.cpuSpikeThresholdPct === 'number' && parsed.cpuSpikeThresholdPct !== 12
            ? parsed.cpuSpikeThresholdPct
            : DEFAULT_CONFIG.cpuSpikeThresholdPct,
        guardEnabled: parsed.guardEnabled === true,
        launchAtLogin: parsed.launchAtLogin === true,
        autoCleanWeekly: parsed.autoCleanWeekly === true,
        lastAutoCleanAt: typeof parsed.lastAutoCleanAt === 'string' ? parsed.lastAutoCleanAt : '',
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
  } catch {
    // fallback to default
  }
  saveUserConfig(DEFAULT_CONFIG);
  return { ...DEFAULT_CONFIG };
}

/** Blocked programs discovered on this machine, kept beside the built-in list. */
export function loadCustomTargets(): SealedTargetDef[] {
  try {
    const list = JSON.parse(fs.readFileSync(path.join(getDataDir(), 'targets.json'), 'utf8'));
    return Array.isArray(list) ? (list as SealedTargetDef[]) : [];
  } catch {
    return [];
  }
}

export function saveCustomTarget(def: SealedTargetDef): void {
  const list = loadCustomTargets().filter((t) => t.key !== def.key);
  list.push(def);
  fs.writeFileSync(path.join(getDataDir(), 'targets.json'), JSON.stringify(list, null, 2), 'utf8');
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
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

/**
 * Remote access, input method, peripherals, fan and CPU scheduling. The pages promise these are left
 * alone, so ending, pausing and switching them off is refused everywhere.
 */
const PROTECTED_PROGRAM_RE = /^(gameviewer.*|wetype_server|razerappengine|razer .*(service|server).*|gamemanagerservice\d*|nvidia broadcast|amd3dvcachesvc|asusfancontrolservice)$/i;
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
