import os from 'os';
import { psq, runPsReadOnly } from './powershell';
import { OPEN_WINDOWS_PROBE } from './windows';
import { BALANCED_PLAN_GUID, DEFAULT_CONFIG, allTargets, isProtectedProgram, loadUserConfig } from './config';
import { startupEntriesOf } from './sameSoftware';
import { discoverApps, exeFromCommand, hasTrayIcon, installFolder, runInventory, type Inventory } from './inventory';
import { COUNTED_AS, recordMetrics } from './history';
import { aboutProgram, productName } from './about';
import { isLowSpace } from './lowSpace';
import { processIdentity } from './processIdentity';
import {
  AnomalyItem,
  HardwareBaseline,
  ProcessMetric,
  ProcessRow,
  SystemAlert,
  ProtectedItemStatus,
  ScanPart,
  SealedTargetStatus,
  SystemScanReport,
  TuningItem
} from './types';

interface RawScanJson {
  hw: {
    cpuName: string;
    gpuName: string;
    displayMode: string;
    totalRamGb: number;
    freeRamGb: number;
    usedRamPct: number;
    cFreeGb: number;
    cTotalGb: number;
    systemDrive: string;
    uptimeHours: number;
    processCount: number;
    handleCount: number;
    dpcPct: number;
    interruptPct: number;
    powerSchemeLine: string;
    pcieAspmAc: number;
    usbSuspendAc: number;
    fastStartup: number;
    hasNvidiaVirtualAudio: boolean;
    animationsOn: boolean;
  };
  mem: { i: number; p: string; m: number; w: boolean }[];
  procs: Array<{
    Name: string;
    Count: number;
    CpuDeltaPct: number;
    TotalCpuSec: number;
    WsMb: number;
    Handles: number;
    Path: string;
    Company: string;
    Description: string;
    HasWindow: boolean;
    ConfirmPct: number | null;
    IoMbps: number;
  }>;
  services: Array<{
    Name: string;
    StartMode: string;
    State: string;
  }>;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, nonEmpty = false): value is string =>
  typeof value === 'string' && (!nonEmpty || value.length > 0);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;

function isRawScanJson(value: unknown): value is RawScanJson {
  if (!isObject(value)) return false;
  const { hw, mem, procs, services } = value;
  if (!isObject(hw) || !Array.isArray(mem) || !Array.isArray(procs) || !Array.isArray(services)) return false;
  const hwStrings = ['cpuName', 'gpuName', 'displayMode', 'powerSchemeLine'] as const;
  const hwNumbers = [
    'totalRamGb', 'freeRamGb', 'usedRamPct', 'cFreeGb', 'cTotalGb', 'uptimeHours',
    'dpcPct', 'interruptPct', 'pcieAspmAc', 'usbSuspendAc', 'fastStartup'
  ] as const;
  if (!text(hw.systemDrive, true) || !/^[a-zA-Z]:$/.test(hw.systemDrive)) return false;
  if (
    !hwStrings.every((key) => text(hw[key])) ||
    !hwNumbers.every((key) => finite(hw[key])) ||
    !nonNegativeInt(hw.processCount) ||
    !nonNegativeInt(hw.handleCount) ||
    !Number.isInteger(hw.pcieAspmAc) ||
    !Number.isInteger(hw.usbSuspendAc) ||
    !Number.isInteger(hw.fastStartup) ||
    typeof hw.hasNvidiaVirtualAudio !== 'boolean' ||
    typeof hw.animationsOn !== 'boolean' ||
    procs.length === 0 ||
    mem.length === 0
  ) {
    return false;
  }
  return (
    mem.every(
      (p) =>
        isObject(p) &&
        nonNegativeInt(p.i) &&
        text(p.p) &&
        finite(p.m) &&
        p.m >= 0 &&
        typeof p.w === 'boolean'
    ) &&
    procs.every(
      (p) =>
        isObject(p) &&
        text(p.Name, true) &&
        nonNegativeInt(p.Count) &&
        finite(p.CpuDeltaPct) &&
        finite(p.TotalCpuSec) &&
        finite(p.WsMb) &&
        nonNegativeInt(p.Handles) &&
        text(p.Path) &&
        text(p.Company) &&
        text(p.Description) &&
        typeof p.HasWindow === 'boolean' &&
        (p.ConfirmPct === null || finite(p.ConfirmPct)) &&
        finite(p.IoMbps)
    ) &&
    services.every(
      (s) => isObject(s) && text(s.Name, true) && text(s.StartMode, true) && text(s.State, true)
    )
  );
}

export const NT_PROBE = String.raw`# Task Manager's own source for private memory and file traffic; one call, no elevation.
try {
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class IgProc {
  [DllImport("ntdll.dll")] static extern int NtQuerySystemInformation(int cls, IntPtr buf, int len, out int need);
  // One row per process: id, private working set, bytes read and written so far.
  public static List<long[]> Snapshot() {
    int size = 1 << 20;
    for (;;) {
      IntPtr buf = Marshal.AllocHGlobal(size);
      try {
        int need;
        int status = NtQuerySystemInformation(5, buf, size, out need);
        if (status == unchecked((int)0xC0000004)) { size = Math.Max(need, size) + 65536; continue; }
        if (status != 0) throw new Exception("NtQuerySystemInformation 0x" + status.ToString("X8"));
        var rows = new List<long[]>();
        long at = 0;
        for (;;) {
          IntPtr p = new IntPtr(buf.ToInt64() + at);
          rows.Add(new long[] { Marshal.ReadIntPtr(p, 80).ToInt64(), Marshal.ReadInt64(p, 8), Marshal.ReadInt64(p, 232) + Marshal.ReadInt64(p, 240) });
          int next = Marshal.ReadInt32(p, 0);
          if (next == 0) break;
          at += next;
        }
        return rows;
      } finally { Marshal.FreeHGlobal(buf); }
    }
  }
}
'@
} catch {}
# The structure above is the 64-bit layout.
function Get-ProcRows { $m = @{}; if ([IntPtr]::Size -eq 8) { try { foreach ($r in [IgProc]::Snapshot()) { $m[[int]$r[0]] = $r } } catch {} }; return $m }
`;

const plainName = (s: string) => s.toLowerCase().replace(/\s+/g, '');

// These run other people's code, so finding one running says nothing about a particular entry.
const HOST_RE = /\\(svchost|rundll32|regsvr32|dllhost|conhost|cmd|powershell|pwsh|wscript|cscript|mshta|msiexec|explorer)\.exe$/;

/**
 * Memory behind each startup entry, counting every process once. A program started from the Run key,
 * a folder, a task or the Store owns what runs from its folder. A service only owns its own process:
 * the app around it (opened by the user) is not something that "starts at boot".
 */
function attributeMemory(inventory: Inventory, procs: { i: number; p: string; m: number; w: boolean }[]): void {
  const own = inventory.startup.filter((s) => s.source !== 'service');
  // Longest key first, so a program installed inside another one's folder keeps its own processes.
  const keys = [...new Set(own.map((s) => s.programKey).filter(Boolean))].sort((a, b) => b.length - a.length);
  const totals = new Map<string, { mb: number; window: boolean }>();
  const byPid = new Map(procs.map((p) => [p.i, p]));
  for (const proc of procs) {
    const exe = proc.p.toLowerCase();
    const key = exe ? keys.find((k) => exe === k || exe.startsWith(`${k}\\`)) : undefined;
    if (!key) continue;
    const sum = totals.get(key) ?? { mb: 0, window: false };
    sum.mb += proc.m;
    sum.window ||= proc.w;
    totals.set(key, sum);
  }
  const running = new Set(procs.map((p) => plainName(p.p.slice(p.p.lastIndexOf('\\') + 1).replace(/\.exe$/i, ''))).filter(Boolean));
  for (const item of inventory.startup) {
    if (item.source === 'service') {
      // Other accounts' processes have no readable path, so go by the pid the service manager reports.
      const proc = byPid.get(inventory.servicePids.get(item.id) ?? -1);
      item.memMb = Math.round(proc?.m ?? 0);
      item.running = Boolean(proc);
      continue;
    }
    let sum = totals.get(item.programKey);
    if (!item.programKey) {
      // Programs in the Windows folder have no folder of their own, so only the exact exe counts.
      const exe = exeFromCommand(item.command).toLowerCase();
      if (!/^[a-z]:\\.+\.exe$/.test(exe) || HOST_RE.test(exe)) item.runningUnknown = true;
      else {
        const mine = procs.filter((p) => p.p.toLowerCase() === exe);
        if (mine.length) sum = { mb: mine.reduce((mb, p) => mb + p.m, 0), window: mine.some((p) => p.w) };
      }
    }
    item.memMb = Math.round(sum?.mb ?? 0);
    item.running = Boolean(sum);
    item.hasWindow = Boolean(sum?.window);
    // A launcher starts the program and exits, leaving it running from another folder. Its memory cannot
    // be credited to this entry, but saying it is not running would be wrong.
    const names = [item.label, item.name.slice(item.name.lastIndexOf('\\') + 1)];
    if (!item.running && names.some((n) => running.has(plainName(n)))) item.runningUnknown = true;
  }
}

/** @param managedServices services the user switched off here, so they stay listed and can be switched back. */
/** The rows of the usage ranking, from one reading of every program. */
export function toProcessRows(allProcs: ProcessMetric[], whitelistSet: Set<string>): ProcessRow[] {
  const cores = os.cpus().length;
  const whitelisted = (n: string) => whitelistSet.has(n.toLowerCase());
  return allProcs
    .filter((p) => !['idle', 'powershell', 'memory compression'].includes(p.name.toLowerCase()))
    .map((p) => ({
      name: p.name,
      label: productName([p.name]) ?? (p.description || p.name),
      count: p.count,
      cpuPct: Math.round((p.cpuDeltaPct / cores) * 10) / 10,
      memMb: Math.round(p.wsMb),
      ioMbps: p.ioMbps || 0,
      // No readable path means it runs under an account we cannot touch.
      isSystem: !p.path || /^[a-z]:\\windows\\/i.test(p.path) || /^(isweep|iguard|electron)$/i.test(p.name),
      whitelisted: whitelisted(p.name),
      isProtected: isProtectedProgram(p.name),
      path: p.path || undefined,
      iconPath: p.path || undefined,
      about: aboutProgram([p.name, p.description], p.company)
    }));
}

export async function runSystemScan(managedServices: string[] = [], onPart?: (part: ScanPart) => void): Promise<SystemScanReport> {
  const onLine = (line: string) => {
    const part = line.match(/^===PART (startup|programs|settings|disks)===$/)?.[1];
    if (part) onPart?.(part as ScanPart);
  };
  const startedAt = Date.now();
  const cfg = loadUserConfig();

  const watchedSvcNames = Array.from(
    new Set([
      ...allTargets().flatMap((t) => t.serviceNames),
      'amd3dvcacheSvc',
      'AsusFanControlService',
      'GameViewerService',
      'Razer Game Manager Service 3'
    ])
  );

  const svcListPs = watchedSvcNames.map(psq).join(', ');

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'

${NT_PROBE}
${OPEN_WINDOWS_PROBE}
# 1. Start 2-second CPU snapshot
$io1 = Get-ProcRows
$ioWatch = [System.Diagnostics.Stopwatch]::StartNew()
$p1Map = @{}
foreach ($p in (Get-Process)) {
  if ($null -ne $p.CPU) { $p1Map[$p.Id] = $p.CPU }
}
$cPerf = Get-Counter -Counter @('\\Processor(_Total)\\% DPC Time', '\\Processor(_Total)\\% Interrupt Time') -SampleInterval 1 -MaxSamples 2
$dpcPct = [math]::Round($cPerf[-1].CounterSamples[0].CookedValue, 2)
$intPct = [math]::Round($cPerf[-1].CounterSamples[1].CookedValue, 2)

# 2. Second process sample
$p2List = Get-Process
$io2 = Get-ProcRows
$ioSecs = [math]::Max(0.5, $ioWatch.Elapsed.TotalSeconds)
$privMb = @{}
$ioById = @{}
foreach ($p in $p2List) {
  $now = $io2[$p.Id]
  $privMb[$p.Id] = if ($now) { $now[1] / 1MB } else { $p.WorkingSet64 / 1MB }
  if ($now -and $io1.ContainsKey($p.Id)) {
    $ioById[$p.Id] = [math]::Max(0.0, $now[2] - $io1[$p.Id][2]) / 1MB / $ioSecs
  }
}
$deltaByName = @{}
$deltaById = @{}
foreach ($p in $p2List) {
  $d = 0.0
  if ($p1Map.ContainsKey($p.Id) -and $null -ne $p.CPU) {
    $d = [math]::Max(0.0, ($p.CPU - $p1Map[$p.Id]))
  }
  $deltaById[$p.Id] = $d
  if (-not $deltaByName.ContainsKey($p.ProcessName)) { $deltaByName[$p.ProcessName] = 0.0 }
  $deltaByName[$p.ProcessName] += $d
}

# A CPU alert needs two readings in a row, so a one-off burst is not reported.
# Programs that can never raise an alert are not worth waiting four seconds for.
$skip = @(${[...cfg.whitelistProcesses, 'Idle', 'powershell', 'WmiPrvSE'].map(psq).join(', ')})
$hot = @($deltaByName.Keys | Where-Object { $skip -notcontains $_ -and ($deltaByName[$_] / 2.0) * 100.0 -ge ${cfg.cpuSpikeThresholdPct} })
$confirmById = @{}
if ($hot.Count -gt 0) {
  $c1 = @{}
  foreach ($p in (Get-Process -Name $hot)) { if ($null -ne $p.CPU) { $c1[$p.Id] = $p.CPU } }
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  Start-Sleep -Seconds 4
  $c2 = @(Get-Process -Name $hot)
  $secs = $watch.Elapsed.TotalSeconds
  foreach ($p in $c2) {
    if ($c1.ContainsKey($p.Id) -and $null -ne $p.CPU) { $confirmById[$p.Id] = [math]::Max(0.0, $p.CPU - $c1[$p.Id]) / $secs * 100.0 }
  }
}

$procGroups = @($p2List | Group-Object { $_.ProcessName + '|' + $_.Path } | ForEach-Object {
  $members = $_.Group
  $nm = $members[0].ProcessName
  $exe = [string]$members[0].Path
  # Version info is read once per path identity, not once per process.
  $ver = if ($exe) { [System.Diagnostics.FileVersionInfo]::GetVersionInfo($exe) } else { $null }
  $dSec = @($members | ForEach-Object { if ($deltaById.ContainsKey($_.Id)) { $deltaById[$_.Id] } else { 0.0 } } | Measure-Object -Sum).Sum
  $io = @($members | ForEach-Object { if ($ioById.ContainsKey($_.Id)) { $ioById[$_.Id] } else { 0.0 } } | Measure-Object -Sum).Sum
  $confirmed = @($members | Where-Object { $confirmById.ContainsKey($_.Id) } | ForEach-Object { $confirmById[$_.Id] })
  [PSCustomObject]@{
    Name        = $nm
    Count       = $members.Count
    CpuDeltaPct = [math]::Round(($dSec / 2.0) * 100.0, 1)
    TotalCpuSec = [math]::Round(($members | Measure-Object CPU -Sum).Sum, 1)
    WsMb        = [math]::Round(($members | ForEach-Object { $privMb[$_.Id] } | Measure-Object -Sum).Sum, 1)
    IoMbps      = [math]::Round($io, 1)
    Handles     = [int](($members | Measure-Object Handles -Sum).Sum)
    Path        = $exe
    Company     = [string]$ver.CompanyName
    Description = [string]$ver.FileDescription
    HasWindow   = [bool]($members | Where-Object { Test-OpenWindow $_ })
    ConfirmPct  = if ($confirmed.Count -gt 0) { [math]::Round(($confirmed | Measure-Object -Sum).Sum, 1) } else { $null }
  }
})

Write-Output '===PART programs==='

# 3. Hardware & Power baseline
$os  = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$gpus = @(Get-CimInstance Win32_VideoController)
# Remote-desktop and emulator tools add virtual adapters; a real card sits on the PCI bus.
$real = @($gpus | Where-Object { $_.PNPDeviceID -like 'PCI\\*' })
if (-not $real.Count) { $real = $gpus }
$mainGpu = ($real | Where-Object { $_.CurrentHorizontalResolution -gt 0 } | Select-Object -First 1)
if (-not $mainGpu) { $mainGpu = $real | Select-Object -First 1 }
$systemDrive = [string]$env:SystemDrive
if ($systemDrive -match '^[a-zA-Z]:') { $systemDrive = $Matches[0] }
elseif ([string]$env:SystemRoot -match '^[a-zA-Z]:') { $systemDrive = $Matches[0] }
else { $systemDrive = '' }
if (-not $systemDrive) { throw 'System drive is missing from SystemDrive and SystemRoot' }
$cDisk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='$systemDrive'" -ErrorAction Stop
if ($null -eq $cDisk) { throw "System drive $systemDrive was not found" }
$hb = (Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power').HiberbootEnabled
$schemeLine = (powercfg /getactivescheme | Out-String).Trim()

function Parse-PowerIdx([string]$raw) {
  $m = [regex]::Match($raw, '0x([0-9a-fA-F]+)')
  if ($m.Success) { return [Convert]::ToInt32($m.Groups[1].Value, 16) }
  return -1
}
$aspmRaw = (powercfg /q SCHEME_CURRENT SUB_PCIEXPRESS ee12f906-d277-404b-b6da-e5fa1a576df5 | Select-String '当前交流|Current AC' | Select-Object -First 1 | Out-String)
$usbRaw  = (powercfg /q SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 | Select-String '当前交流|Current AC' | Select-Object -First 1 | Out-String)

$nvAudio = @(Get-CimInstance Win32_PnPEntity | Where-Object { $_.PNPClass -eq 'AudioEndpoint' -and $_.Status -eq 'OK' -and $_.Name -match 'NVIDIA Broadcast' }).Count -gt 0

# 4. Target services
$watchSvcs = @(${svcListPs})
$svcsOut = @(Get-CimInstance Win32_Service -ErrorAction Stop | Where-Object { $watchSvcs -contains $_.Name } | ForEach-Object {
  [PSCustomObject]@{ Name=$_.Name; StartMode=$_.StartMode; State=$_.State }
})

$payload = [PSCustomObject]@{
  hw = [PSCustomObject]@{
    cpuName               = ($cpu.Name -as [string]).Trim()
    gpuName               = ($mainGpu.Name -as [string]).Trim()
    displayMode           = if ($mainGpu.CurrentHorizontalResolution) { "$($mainGpu.CurrentHorizontalResolution)x$($mainGpu.CurrentVerticalResolution) @ $($mainGpu.CurrentRefreshRate)Hz" } else { 'Unknown' }
    totalRamGb            = [math]::Round($os.TotalVisibleMemorySize / 1MB, 1)
    freeRamGb             = [math]::Round($os.FreePhysicalMemory / 1MB, 1)
    usedRamPct            = [math]::Round((1 - $os.FreePhysicalMemory / $os.TotalVisibleMemorySize) * 100, 1)
    cFreeGb               = [math]::Round($cDisk.FreeSpace / 1GB, 2)
    cTotalGb              = [math]::Round($cDisk.Size / 1GB, 2)
    systemDrive           = $systemDrive
    uptimeHours           = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 2)
    processCount          = $p2List.Count
    handleCount           = [int](($p2List | Measure-Object Handles -Sum).Sum)
    dpcPct                = $dpcPct
    interruptPct          = $intPct
    powerSchemeLine       = $schemeLine
    pcieAspmAc            = Parse-PowerIdx $aspmRaw
    usbSuspendAc          = Parse-PowerIdx $usbRaw
    fastStartup           = if ($null -ne $hb) { [int]$hb } else { -1 }
    hasNvidiaVirtualAudio = $nvAudio
    animationsOn          = ((Get-ItemProperty 'HKCU:\\Control Panel\\Desktop\\WindowMetrics').MinAnimate -ne '0')
  }
  mem      = @($p2List | ForEach-Object { @{ i = $_.Id; p = [string]$_.Path; m = [math]::Round($privMb[$_.Id], 1); w = [bool](Test-OpenWindow $_) } })
  procs    = $procGroups
  services = $svcsOut
}

Write-Output '===PART settings==='
Write-Output "===JSON_BEGIN==="
$payload | ConvertTo-Json -Depth 5 -Compress
Write-Output "===JSON_END==="
`;

  // Include every target's services, not only the blocked ones: a Manual service that is running still
  // has to be seen so it can be stopped and reported.
  const watchServices = Array.from(new Set([...managedServices, ...allTargets().flatMap((t) => t.serviceNames)]));
  const [res, inventory] = await Promise.all([runPsReadOnly(psScript, 45000, onLine), runInventory(watchServices, onLine)]);
  if (res.exitCode !== 0) {
    throw new Error(`体检命令失败，退出代码 ${res.exitCode}：${res.stderr || res.stdout.slice(0, 300)}`);
  }
  const match = res.stdout.match(/===JSON_BEGIN===\s*([\s\S]*?)\s*===JSON_END===/);
  if (!match) {
    throw new Error(`未读取到体检数据：${res.stderr || res.stdout.slice(0, 300)}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    throw new Error('体检数据不是有效的 JSON');
  }
  if (!isRawScanJson(parsed)) throw new Error('体检数据字段不完整或类型无效');
  const raw = parsed;
  const procMap = new Map<string, ProcessMetric>();
  for (const p of raw.procs) {
    procMap.set(processIdentity(p.Name, p.Path), {
      name: p.Name,
      count: p.Count,
      cpuDeltaPct: p.CpuDeltaPct,
      totalCpuSec: p.TotalCpuSec,
      wsMb: p.WsMb,
      handles: p.Handles,
      path: p.Path || undefined,
      company: p.Company || undefined,
      description: p.Description || undefined,
      hasWindow: p.HasWindow,
      confirmPct: p.ConfirmPct ?? undefined,
      ioMbps: p.IoMbps
    });
  }
  const procsByName = new Map<string, ProcessMetric[]>();
  for (const proc of procMap.values()) {
    const key = proc.name.toLowerCase();
    const group = procsByName.get(key);
    if (group) group.push(proc);
    else procsByName.set(key, [proc]);
  }
  const named = (name: string) => procsByName.get(name.toLowerCase()) ?? [];
  attributeMemory(inventory, raw.mem);

  const svcMap = new Map<string, { StartMode: string; State: string }>();
  for (const s of raw.services) {
    svcMap.set(s.Name.toLowerCase(), { StartMode: s.StartMode, State: s.State });
  }


  const schemeGuidMatch = raw.hw.powerSchemeLine.match(/(?<![0-9a-fA-F-])([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?![0-9a-fA-F-])/i);
  const powerSchemeGuid = schemeGuidMatch ? schemeGuidMatch[1].toLowerCase() : '';
  const isBalancedPlan = powerSchemeGuid === BALANCED_PLAN_GUID;
  const schemeNameMatch = raw.hw.powerSchemeLine.match(/\(([^)]+)\)/);
  const powerSchemeName = schemeNameMatch ? schemeNameMatch[1] : isBalancedPlan ? '平衡' : '自定义';

  const hardware: HardwareBaseline = {
    cpuName: raw.hw.cpuName || 'Unknown CPU',
    gpuName: raw.hw.gpuName || 'Unknown GPU',
    displayMode: raw.hw.displayMode,
    totalRamGb: raw.hw.totalRamGb,
    cTotalGb: raw.hw.cTotalGb,
    animationsOn: raw.hw.animationsOn,
    freeRamGb: raw.hw.freeRamGb,
    usedRamPct: raw.hw.usedRamPct,
    cFreeGb: raw.hw.cFreeGb,
    uptimeHours: raw.hw.uptimeHours,
    processCount: raw.hw.processCount,
    handleCount: raw.hw.handleCount,
    dpcPct: raw.hw.dpcPct,
    interruptPct: raw.hw.interruptPct,
    isX3DCpu: /X3D/i.test(raw.hw.cpuName || ''),
    powerSchemeName,
    powerSchemeGuid,
    isBalancedPlan,
    pcieAspmAc: raw.hw.pcieAspmAc,
    usbSuspendAc: raw.hw.usbSuspendAc,
    fastStartup: raw.hw.fastStartup,
    hasNvidiaVirtualAudio: raw.hw.hasNvidiaVirtualAudio
  };

  // Sealed targets: the ones the user blocked, plus built-in ones present on this machine.
  const blockedKeys = new Set(cfg.blockedKeys);
  const allProcs = Array.from(procMap.values());
  const sealedTargets: SealedTargetStatus[] = allTargets().flatMap((def) => {
    const blocked = blockedKeys.has(def.key);
    const own = allProcs.filter((m) =>
      def.folder ? m.path?.toLowerCase().startsWith(`${def.folder.toLowerCase()}\\`) : def.processNames.some((pn) => pn.toLowerCase() === m.name.toLowerCase())
    );
    const runningCount = own.reduce((sum, m) => sum + m.count, 0);
    const starter = inventory.startup.find((i) => {
      if (i.source === 'service' || i.source === 'task' || !i.iconPath) return false;
      const p = i.iconPath.toLowerCase();
      return def.folder ? p.startsWith(`${def.folder.toLowerCase()}\\`) : def.processNames.some((pn) => p.endsWith(`\\${pn.toLowerCase()}.exe`));
    });
    const iconPath = starter?.iconPath || (def.folder
      ? allProcs.find((m) => m.path?.toLowerCase().startsWith(`${def.folder!.toLowerCase()}\\`))?.path
      : def.processNames.map((pn) => named(pn)[0]?.path).find(Boolean));
    const activeServices: string[] = [];
    const runningServices: string[] = [];
    const notDisabledServices: string[] = [];
    let installed = runningCount > 0;
    for (const sn of def.serviceNames) {
      const sv = svcMap.get(sn.toLowerCase());
      if (!sv) continue;
      installed = true;
      const running = sv.State === 'Running';
      if (running) {
        runningServices.push(sn);
        // LightingService in Manual mode triggered on-demand by ArmouryCrateService with 0% CPU is benign
        if (!(sn === 'LightingService' && sv.StartMode === 'Manual')) activeServices.push(sn);
      }
      // A stopped service is not clean while it can still start automatically. Manual targets use
      // Manual mode, Disabled targets use Disabled mode; either way Automatic/Boot/System is unfinished.
      const mode = sv.StartMode || '未知';
      const automatic = mode === 'Auto' || mode === 'Automatic' || mode === 'Boot' || mode === 'System';
      const unfinished = def.serviceMode === 'Disabled' ? mode !== 'Disabled' : automatic;
      if (unfinished && !running) notDisabledServices.push(`${sn}(${mode})`);
    }
    // A blocked program stays listed; anything else is only shown when this machine actually has it.
    if (!blocked && (def.folder || !installed)) return [];
    const startupEntries = startupEntriesOf(def, inventory.startup);
    return [{
      key: def.key,
      label: def.label,
      category: def.category,
      processNames: def.processNames,
      serviceNames: def.serviceNames,
      runningCount,
      activeServices,
      runningServices,
      ...(notDisabledServices.length > 0 ? { notDisabledServices } : {}),
      memMb: Math.round(own.reduce((sum, m) => sum + m.wsMb, 0)),
      hasWindow: own.some((m) => m.hasWindow),
      iconPath,
      tray: hasTrayIcon(inventory.trayPaths, def.folder, def.processNames),
      blocked,
      startupEntries,
      isClean: runningCount === 0 && activeServices.length === 0 && notDisabledServices.length === 0,
      sideEffect: def.sideEffect,
      brief: def.brief,
      rollbackHint: def.rollbackHint
    }];
  });

  // Detect anomalies
  const whitelistSet = new Set(cfg.whitelistProcesses.map((w) => w.toLowerCase()));
  const anomalies: AnomalyItem[] = [];
  const seenAnomalyProcs = new Set<string>();

  for (const st of sealedTargets) {
    // With a window open the user is using it; that is not the program coming back by itself.
    // A stopped service that is merely not disabled yet is shown in the services list, not as a resurrection.
    if (st.blocked && !st.isClean && !st.hasWindow && (st.runningCount > 0 || st.activeServices.length > 0)) {
      anomalies.push({
        id: `resurrect_${st.key}`,
        processName: st.processNames[0] || st.serviceNames[0] || st.key,
        label: st.label,
        reason: 'resurrected',
        severity: 'high',
        metricText:
          st.runningCount > 0
            ? `有 ${st.runningCount} 个进程正在运行`
            : `服务正在运行：${st.activeServices.join(', ')}`,
        title: `已禁用的程序再次运行：${st.label}`,
        description: `${st.runningCount > 0 ? '' : `服务 ${st.activeServices.join(', ')} 正在运行。`}可能由系统更新或计划任务启动，也可能是手动打开后未完全退出。`,
        sideEffect: st.sideEffect,
        rollbackHint: st.rollbackHint,
        requiresAdmin: true,
        actionKind: 'seal_target',
        targetKey: st.key
      });
      for (const pn of st.processNames) seenAnomalyProcs.add(pn.toLowerCase());
    }
  }

  for (const pm of procMap.values()) {
    const lower = pm.name.toLowerCase();
    if (whitelistSet.has(lower) || seenAnomalyProcs.has(lower) || lower === 'idle' || lower === 'powershell' || lower === 'wmiprvse') {
      continue;
    }
    const label = productName([pm.name]) ?? (pm.description || pm.name);
    if (pm.handles >= cfg.handleLeakThreshold) {
      anomalies.push({
        id: `handle_${processIdentity(pm.name, pm.path)}`,
        processName: pm.name,
        processPath: pm.path,
        label,
        reason: 'handle_leak',
        severity: 'high',
        metricText: `${pm.handles.toLocaleString()} 个句柄`,
        title: `${label} 句柄占用过高`,
        description: `已打开 ${pm.handles.toLocaleString()} 个句柄（系统资源）且未释放，正常情况下不超过 ${cfg.handleLeakThreshold.toLocaleString()} 个。长时间运行会影响系统性能。`,
        sideEffect: '仅结束本次运行，该程序可能再次自动启动。',
        rollbackHint: '重新打开该程序即可。',
        requiresAdmin: false,
        actionKind: 'kill_process',
        targetKey: processIdentity(pm.name, pm.path)
      });
    } else if (pm.cpuDeltaPct >= cfg.cpuSpikeThresholdPct && (pm.confirmPct ?? 0) >= cfg.cpuSpikeThresholdPct) {
      anomalies.push({
        id: `cpu_${processIdentity(pm.name, pm.path)}`,
        processName: pm.name,
        processPath: pm.path,
        label,
        reason: 'cpu_spike',
        severity: 'medium',
        metricText: `单核 ${pm.confirmPct}%`,
        title: `${label} 处理器占用持续过高`,
        description: `连续两次检测占用过高（单核\u00a0${pm.cpuDeltaPct}%\u00a0→\u00a0${pm.confirmPct}%，内存\u00a0${pm.wsMb}\u00a0MB）。`,
        sideEffect:
          lower === 'wetype_update'
            ? '仅结束微信输入法的更新进程，不影响输入。可在输入法设置中关闭自动更新。'
            : '如正在使用，请先保存内容。',
        rollbackHint: '重新打开该程序即可。',
        requiresAdmin: false,
        actionKind: 'kill_process',
        targetKey: processIdentity(pm.name, pm.path)
      });
    }
  }

  // Protected items & guardrails
  const getSvcRunning = (name: string) => svcMap.get(name.toLowerCase())?.State === 'Running';
  const getProcCount = (name: string) => named(name).reduce((sum, proc) => sum + proc.count, 0);

  const protectedItems: ProtectedItemStatus[] = [
    {
      id: 'prot_x3d',
      name: 'amd3dvcacheSvc',
      label: 'AMD 3D V-Cache 核心调度',
      kind: 'service',
      isRunning: getSvcRunning('amd3dvcacheSvc'),
      runningCount: getSvcRunning('amd3dvcacheSvc') ? 1 : 0,
      reason: '需要 Windows 平衡电源计划',
      lockedSystem: true
    },
    {
      id: 'prot_fan',
      name: 'AsusFanControlService',
      label: '华硕主板风扇温控服务',
      kind: 'service',
      isRunning: getSvcRunning('AsusFanControlService'),
      runningCount: getSvcRunning('AsusFanControlService') ? 1 : 0,
      reason: '控制机箱和水冷风扇转速',
      lockedSystem: true
    },
    {
      id: 'prot_gameviewer',
      name: 'GameViewer',
      label: 'UU 远程 (GameViewer)',
      kind: 'process',
      isRunning: getProcCount('GameViewer') > 0 || getSvcRunning('GameViewerService'),
      runningCount: getProcCount('GameViewer'),
      reason: '用于远程连接本机',
      lockedSystem: false
    },
    {
      id: 'prot_nvbroadcast',
      name: 'NVIDIA Broadcast',
      label: 'NVIDIA Broadcast 虚拟声卡',
      kind: 'process',
      isRunning: getProcCount('NVIDIA Broadcast') > 0,
      runningCount: getProcCount('NVIDIA Broadcast'),
      reason: hardware.hasNvidiaVirtualAudio
        ? '当前音频输出设备，关闭后没有声音'
        : '降噪和音频输出',
      lockedSystem: hardware.hasNvidiaVirtualAudio
    },
    {
      id: 'prot_razer',
      name: 'RazerAppEngine',
      label: '雷蛇外设驱动 (Synapse)',
      kind: 'process',
      isRunning: getProcCount('RazerAppEngine') > 0,
      runningCount: getProcCount('RazerAppEngine'),
      reason: '用于鼠标灵敏度和按键设置',
      lockedSystem: false
    },
    {
      id: 'prot_wetype',
      name: 'wetype_server',
      label: '微信输入法核心进程',
      kind: 'process',
      isRunning: getProcCount('wetype_server') > 0,
      runningCount: getProcCount('wetype_server'),
      reason: '输入法核心进程，关闭后无法输入',
      lockedSystem: false
    }
  ];

  // Desktop Tunings
  const tunings: TuningItem[] = [
    {
      id: 'pcie_aspm',
      name: 'PCIe 省电 (ASPM)',
      description: '关闭后减少显卡、固态硬盘和网卡的唤醒延迟，待机功耗增加约 2–5 W',
      currentValueLabel:
        hardware.pcieAspmAc === 0 ? '已关闭' : hardware.pcieAspmAc === 1 ? '中等省电' : hardware.pcieAspmAc === 2 ? '最大省电' : '未知',
      isOptimized: hardware.pcieAspmAc === 0,
      optional: hardware.pcieAspmAc < 0,
      locked: false,
      sideEffect: '空闲时不降速，待机功耗增加约 2–5 W。',
      rollbackHint: '可在“更改记录”中恢复为中等省电。',
      targetValue: 0
    },
    {
      id: 'usb_suspend',
      name: 'USB 选择性暂停',
      description: '关闭后减少无线鼠标、耳机和麦克风的唤醒延迟，功耗基本不变',
      currentValueLabel: hardware.usbSuspendAc === 0 ? '已关闭' : hardware.usbSuspendAc === 1 ? '已开启' : '未知',
      isOptimized: hardware.usbSuspendAc === 0,
      optional: hardware.usbSuspendAc < 0,
      locked: false,
      sideEffect: 'USB 设备空闲时不断电，功耗基本不变。',
      rollbackHint: '可在“更改记录”中恢复为开启。',
      targetValue: 0
    },
    {
      id: 'fast_startup',
      name: 'Windows 快速启动',
      description: '关闭后每次关机均为完整关机，开机时间增加约 1–2 秒',
      currentValueLabel: hardware.fastStartup === 0 ? '已关闭' : hardware.fastStartup === 1 ? '已开启' : '未知',
      isOptimized: hardware.fastStartup === 0,
      optional: true,
      locked: false,
      sideEffect: '开机时重新加载系统和驱动，时间增加约 1–2 秒，不影响睡眠和休眠。',
      rollbackHint: '可在“更改记录”中恢复为开启。',
      targetValue: 0
    },
    {
      id: 'x3d_balanced_lock',
      name: hardware.isX3DCpu ? 'X3D 平衡电源计划' : 'Windows 平衡电源计划',
      description: hardware.isX3DCpu
        ? 'X3D 处理器需使用“平衡”电源计划，不建议使用“卓越性能”'
        : '高负载时全速运行，空闲时降低频率',
      currentValueLabel: hardware.powerSchemeName,
      isOptimized: hardware.isBalancedPlan,
      locked: hardware.isBalancedPlan,
      sideEffect: '使用平衡电源计划。',
      rollbackHint: '系统默认电源计划。',
      targetValue: 0
    }
  ];

  const cores = os.cpus().length;
  const processes = toProcessRows(allProcs, whitelistSet);

  // Built-in entries already cover their programs, and blocked folders are listed as blocked.
  const covered = new Set(sealedTargets.flatMap((t) => t.processNames.map((n) => n.toLowerCase())));
  const blockedFolders = new Set(allTargets().filter((t) => t.folder && blockedKeys.has(t.key)).map((t) => t.folder!.toLowerCase()));
  const discoveredApps = discoverApps(allProcs, inventory.startup, cores, whitelistSet, inventory.trayPaths, true);
  const enabledFolders = new Set(
    inventory.startup.flatMap((item) => {
      if (!item.enabled) return [];
      const folder = installFolder(exeFromCommand(item.command));
      return folder ? [folder.toLowerCase()] : [];
    })
  );
  const apps = discoveredApps.filter(
    (a) =>
      enabledFolders.has(a.folder.toLowerCase()) &&
      !blockedFolders.has(a.folder.toLowerCase()) &&
      !a.processNames.some((n) => covered.has(n.toLowerCase()))
  );

  // Things the user told us to leave alone say so in the startup list too. The names iSweep ships in
  // that list only keep it quiet about heavy use; they are not something the user asked for.
  const stock = new Set(DEFAULT_CONFIG.whitelistProcesses.map((w) => w.toLowerCase()));
  const chosen = (name: string) => whitelistSet.has(name) && !stock.has(name);
  for (const item of inventory.startup) {
    const exe = exeFromCommand(item.command).split('\\').pop()!.replace(/\.exe$/i, '').toLowerCase();
    if (chosen(exe) || chosen(item.name.toLowerCase())) item.caution = '已加入白名单';
  }

  const alerts: SystemAlert[] = [];
  for (const d of inventory.disks) {
    const health = d.health.trim().toLowerCase();
    // Unknown is inconclusive, not evidence of failure; every other new state remains conservatively alertable.
    if (health && health !== 'healthy' && health !== 'unknown') {
      alerts.push({
        id: `disk_${d.name}`,
        severity: 'high',
        title: `硬盘状态异常：${d.name}`,
        description: `Windows 报告的健康状态为 ${d.health}。请先备份重要文件，并考虑更换硬盘。`
      });
    }
  }
  if (raw.hw.cTotalGb > 0 && isLowSpace(hardware.cFreeGb, raw.hw.cTotalGb)) {
    alerts.push({
      id: 'low_space',
      severity: 'medium',
      title: `${raw.hw.systemDrive.replace(/:$/, '')} 盘剩余 ${hardware.cFreeGb} GB`,
      description: '可用空间不足会影响系统更新。可在“垃圾清理”中查看占用空间较大的文件。'
    });
  }

  recordMetrics({
    t: new Date().toISOString(),
    processCount: hardware.processCount,
    freeRamGb: hardware.freeRamGb,
    cFreeGb: hardware.cFreeGb,
    startupOn: inventory.startup.filter((i) => i.enabled).length,
    countedAs: COUNTED_AS
  }, inventory.ok);

  return {
    processes,
    apps,
    discoveredApps,
    startup: inventory.startup,
    startupRead: inventory.ok,
    disks: inventory.disks,
    alerts,
    timestamp: new Date().toISOString(),
    scanDurationMs: Date.now() - startedAt,
    hardware,
    anomalies,
    sealedTargets,
    // Only what this machine actually has.
    protectedItems: protectedItems.filter((p) => p.isRunning || (p.kind === 'service' && svcMap.has(p.name.toLowerCase()))),
    tunings
  };
}
