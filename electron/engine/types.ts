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

export interface SystemScanReport {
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
  kind: 'clean_cache' | 'kill_process' | 'seal_target' | 'set_tuning';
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
}
