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
  cTotalGb: number;
  /** Windows animation effects are switched on. */
  animationsOn: boolean;
}

export interface ProcessMetric {
  path?: string;
  company?: string;
  description?: string;
  hasWindow?: boolean;
  /** Second CPU sample, taken only when the first one crossed the alert threshold. */
  confirmPct?: number;
  ioMbps?: number;
  name: string;
  count: number;
  cpuDeltaPct: number;
  totalCpuSec: number;
  wsMb: number;
  handles: number;
}

/** The parts of a check, reported as each one finishes. */
export type ScanPart = 'startup' | 'programs' | 'settings' | 'disks';

export interface AnomalyItem {
  id: string;
  processName: string;
  /** Executable path that distinguishes equal names in different folders. */
  processPath?: string;
  /** The name people know it by. */
  label: string;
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
  iconPath?: string;
  key: string;
  label: string;
  category: string;
  processNames: string[];
  serviceNames: string[];
  runningCount: number;
  activeServices: string[];
  /** Every running target service, including benign manual-mode exceptions. */
  runningServices?: string[];
  /** Services that should be disabled but are only stopped, so they are not clean yet. */
  notDisabledServices?: string[];
  memMb: number;
  hasWindow: boolean;
  /** Has a tray icon, so the user may well be using it. */
  tray?: boolean;
  /** The user asked for this one to stay off. */
  blocked: boolean;
  /** Startup entries of the same software; `covered` ones are switched off by blocking it. */
  startupEntries?: { id: string; covered: boolean; enabled?: boolean }[];
  isClean: boolean;
  sideEffect: string;
  /** The same in one line of a list. */
  brief?: string;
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

export interface TuningItem {
  id: 'pcie_aspm' | 'usb_suspend' | 'fast_startup' | 'x3d_balanced_lock';
  name: string;
  description: string;
  currentValueLabel: string;
  isOptimized: boolean;
  /** Has a cost the user would notice, so it is offered but not recommended. */
  optional?: boolean;
  locked: boolean;
  sideEffect: string;
  rollbackHint: string;
  targetValue: number;
}

/** One row of the "what is using my computer" ranking (processes grouped by name). */
/** What every program is using at this moment, taken on request. */
/** One program's memory, for the bar in the header. */
export type MemoryRow = Pick<ProcessRow, 'name' | 'label' | 'memMb' | 'isSystem' | 'iconPath' | 'about'> & {
  /** It has a window open, so someone is using it. */
  open?: boolean;
};

export interface LiveSample {
  at: string;
  /** Share of the whole processor in use, 0-100. */
  cpuPct: number;
  /** Share of memory in use, 0-100. */
  memPct: number;
  processes: ProcessRow[];
}

export interface ProcessRow {
  name: string;
  label: string;
  count: number;
  /** Share of the whole machine, 0-100. */
  cpuPct: number;
  /** Private working set, the figure Task Manager shows. */
  memMb: number;
  /** File data read and written per second during the check. */
  ioMbps: number;
  isSystem: boolean;
  whitelisted: boolean;
  /** Never ended or paused: remote access, input method, peripheral and cooling software. */
  isProtected: boolean;
  /** Executable path; iconPath remains for display and older reports. */
  path?: string;
  iconPath?: string;
  /** What the program is and what stops working without it; absent when iSweep does not know it. */
  about?: string;
}

export type StartupSource = 'run_user' | 'run_machine' | 'run_machine32' | 'folder_user' | 'folder_common' | 'task' | 'service' | 'store';

export interface StartupItem {
  id: string;
  source: StartupSource;
  name: string;
  label: string;
  command: string;
  publisher: string;
  enabled: boolean;
  requiresAdmin: boolean;
  /** Security software and iSweep's own protected services cannot be switched off. */
  locked: boolean;
  /** Set when switching it off deserves a second thought. */
  caution?: string;
  /** The StartupApproved bytes as found, so undo can put them back exactly. */
  approvedHex?: string;
  /** Store apps only: the StartupTask state as found. */
  storeState?: number;
  /** Services only: the StartMode as found, so undo can restore Disabled/Boot/System too. */
  serviceStartMode?: string;
  /** Lower-case folder (or exe) that stands for the program; empty when it cannot be told apart. */
  programKey: string;
  /** Memory the whole program holds right now, shared by all of its entries. */
  memMb: number;
  running: boolean;
  /** The command runs through a host such as conhost, so whether it is running cannot be told. */
  runningUnknown?: boolean;
  hasWindow: boolean;
  /** The program's exe, for its icon. */
  iconPath?: string;
  /** What the program is and what stops working without it; absent when iSweep does not know it. */
  about?: string;
}

/** A third-party program that keeps running or waking up in the background. */
export interface BackgroundApp {
  iconPath?: string;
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
  /** Has a tray icon, so the user may well be using it. */
  tray?: boolean;
  caution?: string;
  /** What the program is and what stops working without it; absent when iSweep does not know it. */
  about?: string;
}

export interface DiskInfo {
  name: string;
  mediaType: string;
  health: string;
  sizeGb: number;
  /** Windows runs from this disk. */
  system: boolean;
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
  /** Which way of counting startupOn uses; missing in old readings. Different ways cannot be compared. */
  countedAs?: number;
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
  /** True when the time budget ran out or any file/directory could not be measured. */
  partial: boolean;
}

export interface FocusState {
  active: boolean;
  since?: string;
  paused: { pid: number; name: string; started: string }[];
  /** Set when pausing or resuming some programs failed; the state file is kept so it can be retried. */
  error?: string;
}

/** Stages of carrying out a plan, in the order they happen. */
export type ExecStep = 'backup' | 'user' | 'admin' | 'approved' | 'done';

/** What switching programs off came to, measured after Windows was signed in to again. */
export interface BootEffect {
  /** Startup programs switched off that have stayed off. */
  startupOff: number;
  /** Memory the switched-off programs held before, and hold now. */
  beforeMb: number;
  nowMb: number;
  /** Programs that are set to start again, or are running again. */
  back: string[];
  signedInAt: string;
  /** The point these changes were counted from; kept by the page to show the same report again. */
  since: number;
}

/** Too soon after sign-in to measure; ask again after this long. */
export interface BootWait {
  waitMs: number;
}

export interface QuickFacts {
  totalRamGb: number;
  freeRamGb: number;
  cFreeGb: number;
  cTotalGb: number;
  /** By the one rule for a nearly full drive, in lowSpace.ts. */
  cLow?: boolean;
  uptimeHours: number;
}

export interface SystemScanReport {
  processes: ProcessRow[];
  /** What the pages offer. Already blocked and covered programs are filtered out. */
  apps: BackgroundApp[];
  /** Unfiltered discovery evidence used only to authorize custom-target execution. */
  discoveredApps: BackgroundApp[];
  startup: StartupItem[];
  startupRead: boolean;
  disks: DiskInfo[];
  alerts: SystemAlert[];
  timestamp: string;
  scanDurationMs: number;
  hardware: HardwareBaseline;
  anomalies: AnomalyItem[];
  sealedTargets: SealedTargetStatus[];
  protectedItems: ProtectedItemStatus[];
  tunings: TuningItem[];
}

export type ActionKind = 'kill_process' | 'seal_target' | 'set_tuning' | 'set_startup';
export type SnapshotItemKind = ActionKind | 'clean_cache';

export interface ActionItem {
  id: string;
  kind: ActionKind;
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
  message: string;
}

/** Leftovers nobody reads again, caches that get rebuilt, and the recycle bin. */
export type JunkGroup = 'leftover' | 'cache' | 'recycle';

export interface JunkItem {
  id: string;
  group: JunkGroup;
  name: string;
  description: string;
  consequence: string;
  /** Only what a clean would delete; files too new or in a protected folder are not counted. */
  sizeMb: number;
  fileCount: number;
  /** Windows does not let this account look inside, so the size is not known. */
  unknown: boolean;
  /** Only partly measured: the real size is larger. */
  partial: boolean;
  /** Still being counted: the figures so far. */
  measuring?: boolean;
  /** The program whose files these are is open, so part of them cannot be deleted now. */
  openApp?: string;
  /** The last clean could not delete any of it because it was in use. */
  stuck?: boolean;
}

/** Where one item stands while a clean runs. */
export interface JunkStep {
  id: string;
  state: 'waiting' | 'running' | 'done';
  /** Files deleted so far. */
  files: number;
  freedMb: number;
  skipped: number;
}

export interface JunkLog {
  lastAt: string;
  lastFreedMb: number;
  totalFreedMb: number;
  /** Rules the last clean got nothing out of because everything was in use. */
  stuck?: string[];
}

export interface JunkReport {
  items: JunkItem[];
  installers: SpaceEntry[];
  cFreeGb: number | null;
  log: JunkLog | null;
}

export interface JunkResult {
  freedMb: number;
  deletedFiles: number;
  skippedFiles: number;
  /** Names of rules whose folders could not be read because access was denied. */
  denied: string[];
  /** Names of items that could not be cleaned at all. */
  failed: string[];
  /** Ids of rules where every file was in use. */
  stuck: string[];
  /** Ids of rules that ran, whatever they achieved. */
  tried: string[];
}

export interface ExecuteResult {
  success: boolean;
  snapshotId?: string;
  snapshotPath?: string;
  uacCancelled?: boolean;
  /** Main-process confirmation that at least one action actually ran. */
  changed?: boolean;
  logs: string[];
  error?: string;
}

export interface SnapshotItemRecord {
  actionId: string;
  kind: SnapshotItemKind;
  title: string;
  rollbackHint: string;
  reversible: boolean;
  prevState?: Record<string, unknown>;
  payload: Record<string, string | number | boolean | string[]>;
  /** This one change has been undone. */
  restored?: boolean;
  /** The check afterwards showed this change had not taken. */
  failed?: boolean;
  /** Main-process execution outcome, absent only in snapshots from older versions. */
  execution?: 'confirmed' | 'not_needed' | 'failed' | 'unknown';
  /** Independent restore attempt state; never inferred from the original action outcome. */
  rollbackStatus?: 'pending' | 'confirmed' | 'not_attempted' | 'failed' | 'unknown';
  /** Matches the sidecar done journal before a restore can be committed. */
  rollbackAttemptId?: string;
}

export interface SnapshotRecord {
  id: string;
  timestamp: string;
  summary: string;
  items: SnapshotItemRecord[];
  rollbackScriptPath: string;
  restored?: boolean;
  /** What the run printed, to find out later why something did not take. */
  logs?: string[];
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
  /** Check for new versions, download them and install on quit. */
  autoUpdate: boolean;
  /** Programs the user unticked or switched back on: still listed, never ticked in advance. */
  keptKeys: string[];
  /** Programs the user asked not to hear about again. */
  ignored: IgnoredProgram[];
}

export interface IgnoredProgram {
  key: string;
  name: string;
}

export interface UpdateState {
  status: 'unsupported' | 'idle' | 'checking' | 'downloading' | 'ready' | 'latest' | 'error';
  current: string;
  /** The newer version, once one is found. */
  version?: string;
  percent?: number;
  message?: string;
}
