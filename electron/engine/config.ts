import fs from 'fs';
import path from 'path';
import os from 'os';
import { UserConfig } from './types';

export function getDataDir(): string {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const dir = path.join(appData, 'iGuard');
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
    'iGuard',
    'electron'
  ],
  handleLeakThreshold: 15000,
  cpuSpikeThresholdPct: 12
};

export function loadUserConfig(): UserConfig {
  const cfgPath = path.join(getDataDir(), 'config.json');
  try {
    if (fs.existsSync(cfgPath)) {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, 'utf8')) as Partial<UserConfig>;
      const whitelist = Array.isArray(parsed.whitelistProcesses)
        ? parsed.whitelistProcesses
        : DEFAULT_CONFIG.whitelistProcesses;
      return {
        // A list saved as RigGuard must keep protecting the app under its new name. Renaming the
        // entry (rather than adding one) leaves the user free to remove it afterwards.
        whitelistProcesses: [...new Set(whitelist.map((name) => (name === 'RigGuard' ? 'iGuard' : name)))],
        handleLeakThreshold:
          typeof parsed.handleLeakThreshold === 'number'
            ? parsed.handleLeakThreshold
            : DEFAULT_CONFIG.handleLeakThreshold,
        cpuSpikeThresholdPct:
          typeof parsed.cpuSpikeThresholdPct === 'number'
            ? parsed.cpuSpikeThresholdPct
            : DEFAULT_CONFIG.cpuSpikeThresholdPct
      };
    }
  } catch {
    // fallback to default
  }
  saveUserConfig(DEFAULT_CONFIG);
  return { ...DEFAULT_CONFIG };
}

export function saveUserConfig(cfg: UserConfig): UserConfig {
  const cfgPath = path.join(getDataDir(), 'config.json');
  fs.writeFileSync(cfgPath, JSON.stringify(cfg, null, 2), 'utf8');
  return cfg;
}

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
  sideEffect: string;
  rollbackHint: string;
}

export const SEALED_TARGET_DEFS: SealedTargetDef[] = [
  {
    key: 'asus_framework',
    label: '华硕 Armoury 软渲染框架与灯效轮询',
    category: '外设套件',
    processNames: ['asus_framework', 'ArmourySocketServer', 'ArmouryHtmlDebugServer', 'ArmourySwAgent', 'AcPowerNotification'],
    serviceNames: ['SONiXDDRService', 'LightingService'],
    serviceMode: 'Manual',
    taskFilters: ['\\ASUS\\ArmourySocketServer', '\\ASUS\\AcPowerNotification', '\\ASUS\\P508PowerAgent_sdk'],
    sideEffect: '仅停用后台 WebGL 软渲染与内存/主板 RGB 灯效轮询；严格保留主板风扇温控（AsusFanControlService）。',
    rollbackHint: '可在「更改记录」一键恢复 LightingService / SONiXDDRService 与 \\ASUS\\ 计划任务。'
  },
  {
    key: 'asus_adu',
    label: '华硕 DriverHub (ADU) 驱动推送助手',
    category: '外设套件',
    processNames: ['ADU', 'ASUS DriverHub'],
    serviceNames: [],
    serviceMode: 'Disabled',
    taskFilters: ['\\ASUS\\AsusDriverHub'],
    sideEffect: '停止 ADU 后台句柄泄漏与驱动推送，不影响主板风扇曲线与硬件驱动运行。',
    rollbackHint: '可在「更改记录」重新启用 \\ASUS\\AsusDriverHub 计划任务。'
  },
  {
    key: 'onedrive',
    label: 'Microsoft OneDrive 后台驻留与自唤醒',
    category: '系统附带',
    processNames: ['OneDrive', 'OneDrive.Sync.Service', 'FileCoAuth'],
    serviceNames: ['OneDrive Updater Service'],
    serviceMode: 'Manual',
    taskFilters: ['OneDrive*'],
    startupRunNames: ['OneDrive'],
    sideEffect: '禁止 OneDrive 开机自启与后台静默同步；绝不删除本地 OneDrive 文件夹中的任何数据。',
    rollbackHint: '可在「更改记录」一键恢复 OneDrive 自启、服务与计划任务。'
  },
  {
    key: 'ccleaner',
    label: 'CCleaner 7 后台监控与隐藏计划任务',
    category: '清理套件',
    processNames: ['CCleaner', 'CCleaner_service'],
    serviceNames: ['CCleaner7'],
    serviceMode: 'Disabled',
    taskFilters: ['\\Piriform\\*'],
    sideEffect: '保留软件本体与授权，仅禁止后台实时监控与延迟重新启动；需要时仍可手动恢复。',
    rollbackHint: '可在「更改记录」一键恢复 CCleaner7 服务与 \\Piriform\\ 计划任务。'
  },
  {
    key: 'qiyi',
    label: '爱奇艺后台驻留服务 (QiyiService)',
    category: '国内客户端',
    processNames: ['QiyiService'],
    serviceNames: ['QiyiService'],
    serviceMode: 'Manual',
    taskFilters: [],
    sideEffect: '关闭开机后台驻留服务，手动打开爱奇艺看视频不受影响。',
    rollbackHint: '可在「更改记录」将 QiyiService 恢复为 Automatic。'
  },
  {
    key: 'androws',
    label: 'AndrowsSvr 卸载残留死服务',
    category: '系统残留',
    processNames: [],
    serviceNames: ['AndrowsSvr'],
    serviceMode: 'Disabled',
    taskFilters: [],
    sideEffect: '禁用已卸载应用遗留的无效服务，消除开机系统日志 Event 7000 报错。',
    rollbackHint: '可在「更改记录」恢复原服务启动类型。'
  },
  {
    key: 'uwp_bloat',
    label: 'MSTeams / OpenAI.Codex 开机自启与推广任务',
    category: '非必需自启',
    processNames: ['codex-computer-use', 'ms-teams'],
    serviceNames: [],
    serviceMode: 'Manual',
    taskFilters: ['\\SoftLanding\\*'],
    uwpPaths: [
      'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\MSTeams_8wekyb3d8bbwe\\TeamsTfwStartupTask',
      'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData\\OpenAI.Codex_2p2nqsd0c76g0\\App'
    ],
    sideEffect: '改为按需手动打开，不影响客户端正常使用。',
    rollbackHint: '可在「更改记录」或 Windows“设置→应用→启动”中一键恢复。'
  }
];
