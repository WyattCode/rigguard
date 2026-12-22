export type RiskTier = 'safe' | 'warn' | 'locked';

export interface HardwareBaseline {
  cpuName: string;
  gpuName: string;
  displayMode: string;
  totalRamGb: number;
  freeRamGb: number;
  usedRamPct: number;
  cFreeGb: number;
  uptimeHours: number;
  processCount: number;
  handleCount: number;
  dpcPct: number;
  interruptPct: number;
  isX3DCpu: boolean;
  powerSchemeName: string;
  powerSchemeGuid: string;
  isBalancedPlan: boolean;
  pcieAspmAc: number;
  usbSuspendAc: number;
  fastStartup: number;
  hasNvidiaVirtualAudio: boolean;
}

export interface ProcessMetric {
  path?: string;
  company?: string;
  description?: string;
  hasWindow?: boolean;
  /** Second CPU sample, taken only when the first one crossed the alert threshold. */
  confirmPct?: number;
  name: string;
  count: number;
  cpuDeltaPct: number;
  totalCpuSec: number;
  wsMb: number;
  handles: number;
}

export interface AnomalyItem {
  id: string;
  processName: string;
  reason: 'handle_leak' | 'cpu_spike' | 'resurrected';
  severity: 'high' | 'medium';
  metricText: string;
  title: string;
  description: string;
  sideEffect: string;
  rollbackHint: string;
  requiresAdmin: boolean;
  actionKind: 'kill_process' | 'seal_target';
  targetKey: string;
}

export interface SealedTargetStatus {
  key: string;
  label: string;
  category: string;
  processNames: string[];
  serviceNames: string[];
  runningCount: number;
  activeServices: string[];
  /** The user asked for this one to stay off. */
  blocked: boolean;
  isClean: boolean;
  sideEffect: string;
  rollbackHint: string;
}

export interface ProtectedItemStatus {
  id: string;
  name: string;
  label: string;
  kind: 'service' | 'process' | 'guardrail';
  isRunning: boolean;
  runningCount: number;
  reason: string;
  lockedSystem: boolean;
}

export interface CacheItem {
  id: string;
  tier: 'safe' | 'protected';
  name: string;
  path: string;
  sizeMb: number;
  fileCount: number;
  description: string;
  riskNote: string;
  defaultSelected: boolean;
  requiresAdmin: boolean;
}

export interface TuningItem {
  id: 'pcie_aspm' | 'usb_suspend' | 'fast_startup' | 'x3d_balanced_lock';
  name: string;
  description: string;
  currentValueLabel: string;
  isOptimized: boolean;
  locked: boolean;
  sideEffect: string;
  rollbackHint: string;
  targetValue: number;
}

/** One row of the "what is using my computer" ranking (processes grouped by name). */
export interface ProcessRow {
  name: string;
  label: string;
  count: number;
  /** Share of the whole machine, 0-100. */
  cpuPct: number;
  memMb: number;
  isSystem: boolean;
  whitelisted: boolean;
  /** Never ended or paused: remote access, input method, peripheral and cooling software. */
  isProtected: boolean;
}

export type StartupSource = 'run_user' | 'run_machine' | 'run_machine32' | 'folder_user' | 'folder_common' | 'task' | 'service';

export interface StartupItem {
  id: string;
  source: StartupSource;
  name: string;
  label: string;
  command: string;
  publisher: string;
  enabled: boolean;
  requiresAdmin: boolean;
  /** Security software and iGuard's own protected services cannot be switched off. */
  locked: boolean;
  /** Set when switching it off deserves a second thought. */
  caution?: string;
  /** The StartupApproved bytes as found, so undo can put them back exactly. */
  approvedHex?: string;
}

/** A third-party program that keeps running or waking up in the background. */
export interface BackgroundApp {
  key: string;
  label: string;
  publisher: string;
  folder: string;
  processNames: string[];
  serviceNames: string[];
  taskNames: string[];
  startupIds: string[];
  runningCount: number;
  memMb: number;
  cpuPct: number;
  hasWindow: boolean;
  caution?: string;
}

export interface DiskInfo {
  name: string;
  mediaType: string;
  health: string;
  sizeGb: number;
}

export interface SystemAlert {
  id: string;
  severity: 'high' | 'medium';
  title: string;
  description: string;
}

export interface MetricPoint {
  t: string;
  processCount: number;
  freeRamGb: number;
  cFreeGb: number;
  startupOn: number;
}

export interface SpaceEntry {
  path: string;
  name: string;
  sizeMb: number;
  /** This folder was only partly measured, so the real size is larger. */
  partial?: boolean;
}

export interface SpaceReport {
  folders: SpaceEntry[];
  files: SpaceEntry[];
  /** True when the time budget ran out before everything was measured. */
  partial: boolean;
}

export interface FocusState {
  active: boolean;
  since?: string;
  paused: { pid: number; name: string; started: string }[];
}

export interface SystemScanReport {
  processes: ProcessRow[];
  apps: BackgroundApp[];
  startup: StartupItem[];
  startupRead: boolean;
  disks: DiskInfo[];
  alerts: SystemAlert[];
  history: MetricPoint[];
  timestamp: string;
  scanDurationMs: number;
  hardware: HardwareBaseline;
  anomalies: AnomalyItem[];
  sealedTargets: SealedTargetStatus[];
  protectedItems: ProtectedItemStatus[];
  caches: CacheItem[];
  tunings: TuningItem[];
  topByCpu: ProcessMetric[];
  topByHandles: ProcessMetric[];
}

export interface ActionItem {
  id: string;
  kind: 'clean_cache' | 'kill_process' | 'seal_target' | 'set_tuning' | 'set_startup';
  title: string;
  impactNote: string;
  rollbackNote: string;
  requiresAdmin: boolean;
  payload: Record<string, string | number | boolean | string[]>;
}

export interface DailyCleanResult {
  success: boolean;
  deletedFiles: number;
  freedMb: number;
  remainingTempMb: number;
  message: string;
}

export interface ExecuteResult {
  success: boolean;
  snapshotId?: string;
  snapshotPath?: string;
  uacCancelled?: boolean;
  logs: string[];
  error?: string;
}

export interface SnapshotItemRecord {
  actionId: string;
  kind: ActionItem['kind'];
  title: string;
  rollbackHint: string;
  reversible: boolean;
  prevState?: Record<string, unknown>;
  payload: Record<string, string | number | boolean | string[]>;
}

export interface SnapshotRecord {
  id: string;
  timestamp: string;
  summary: string;
  items: SnapshotItemRecord[];
  rollbackScriptPath: string;
  restored?: boolean;
}

export interface UserConfig {
  whitelistProcesses: string[];
  handleLeakThreshold: number;
  cpuSpikeThresholdPct: number;
  /** Opt-in: stay in the tray after the window closes and watch for trouble. */
  guardEnabled: boolean;
  launchAtLogin: boolean;
  autoCleanWeekly: boolean;
  lastAutoCleanAt: string;
  /** Programs the user picked to pause in focus mode. */
  focusList: string[];
  /** Keys of background targets the user has blocked; only these can "come back". */
  blockedKeys: string[];
}
