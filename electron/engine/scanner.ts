import os from 'os';
import path from 'path';
import { psq, runPsReadOnly } from './powershell';
import { allTargets, isProtectedProgram, loadUserConfig, SEALED_TARGET_DEFS } from './config';
import { discoverApps, exeFromCommand, hasTrayIcon, runInventory, type Inventory } from './inventory';
import { recordMetrics } from './history';
import {
  AnomalyItem,
  CacheItem,
  HardwareBaseline,
  ProcessMetric,
  ProcessRow,
  SystemAlert,
  ProtectedItemStatus,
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
  caches: Array<{
    Id: string;
    SizeMb: number;
    Files: number;
  }>;
}

export interface CacheCatalogEntry {
  id: string;
  tier: 'safe' | 'protected';
  name: string;
  path: string;
  description: string;
  riskNote: string;
  defaultSelected: boolean;
  requiresAdmin: boolean;
}

export function getCacheCatalog(): CacheCatalogEntry[] {
  const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local');
  const userProfile = os.homedir();
  const userTemp = process.env.TEMP || path.join(localAppData, 'Temp');

  return [
    {
      id: 'user_temp',
      tier: 'safe',
      name: '用户临时目录 (%TEMP%)',
      path: userTemp,
      description: '自动跳过近 10 分钟活跃文件及开发工具占用文件，专清过期更新包与残留日志',
      riskNote: '零副作用，随时可安全清理',
      defaultSelected: true,
      requiresAdmin: false
    },
    {
      id: 'crash_dumps',
      tier: 'safe',
      name: '程序崩溃转储 (CrashDumps)',
      path: path.join(localAppData, 'CrashDumps'),
      description: '历史程序崩溃遗留的 .dmp 转储文件',
      riskNote: '零副作用，不影响已安装软件',
      defaultSelected: true,
      requiresAdmin: false
    },
    {
      id: 'user_wer',
      tier: 'safe',
      name: 'Windows 错误报告缓存 (WER)',
      path: path.join(localAppData, 'Microsoft', 'Windows', 'WER'),
      description: '历史错误上报队列缓存文件',
      riskNote: '零副作用',
      defaultSelected: true,
      requiresAdmin: false
    },
    {
      id: 'win_temp',
      tier: 'safe',
      name: '系统临时目录 (C:\\Windows\\Temp)',
      path: 'C:\\Windows\\Temp',
      description: '系统级安装与服务遗留临时文件',
      riskNote: '安全清理，需管理员权限',
      defaultSelected: false,
      requiresAdmin: true
    },
    {
      id: 'wu_download',
      tier: 'safe',
      name: 'Windows Update 下载缓存',
      path: 'C:\\Windows\\SoftwareDistribution\\Download',
      description: '已安装系统更新遗留的安装包缓存',
      riskNote: '安全清理，需管理员权限',
      defaultSelected: false,
      requiresAdmin: true
    },
    {
      id: 'dev_playwright',
      tier: 'protected',
      name: 'Playwright 浏览器内核缓存',
      path: path.join(localAppData, 'ms-playwright'),
      description: '自动化测试 / 浏览器代理本地内核镜像',
      riskNote: '清理后下次运行 Playwright 需重新下载 1–1.5 GB',
      defaultSelected: false,
      requiresAdmin: false
    },
    {
      id: 'dev_nuget',
      tier: 'protected',
      name: 'NuGet 依赖包缓存 (.nuget)',
      path: path.join(userProfile, '.nuget', 'packages'),
      description: '.NET 项目本地离线依赖包仓库',
      riskNote: '清理后下次编译 .NET 项目需重新拉取依赖',
      defaultSelected: false,
      requiresAdmin: false
    },
    {
      id: 'dev_uv',
      tier: 'protected',
      name: 'Python uv 极速安装缓存',
      path: path.join(localAppData, 'uv', 'cache'),
      description: 'uv 硬链接加速缓存，创建虚拟环境秒级复用',
      riskNote: '清理后新建 Python 环境需重新联网下载包',
      defaultSelected: false,
      requiresAdmin: false
    },
    {
      id: 'dev_pip_npm',
      tier: 'protected',
      name: 'pip / npm 下载缓存',
      path: path.join(localAppData, 'pip', 'cache'),
      description: 'Python pip 离线轮子缓存',
      riskNote: '清理后重装包需联网下载',
      defaultSelected: false,
      requiresAdmin: false
    },
    {
      id: 'gpu_nv_dx',
      tier: 'protected',
      name: 'NVIDIA 着色器缓存 (DXCache)',
      path: path.join(localAppData, 'NVIDIA', 'DXCache'),
      description: 'RTX 显卡预编译好的 DirectX 着色器',
      riskNote: '不建议清理：删后重进 3D 游戏会短暂触发着色器编译卡顿',
      defaultSelected: false,
      requiresAdmin: false
    },
    {
      id: 'browser_chrome',
      tier: 'protected',
      name: 'Chrome 静态资源缓存 (不含登录态)',
      path: path.join(localAppData, 'Google', 'Chrome', 'User Data', 'Default', 'Cache'),
      description: '网页图片与静态脚本缓存（不碰 Cookie/密码）',
      riskNote: '保留可加快网页加载；仅在空间紧张或网页显示异常时建议清理',
      defaultSelected: false,
      requiresAdmin: false
    }
  ];
}

const NT_PROBE = String.raw`# Task Manager's own source for private memory and file traffic; one call, no elevation.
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
  for (const item of inventory.startup) {
    if (item.source === 'service') {
      // Other accounts' processes have no readable path, so go by the pid the service manager reports.
      const proc = byPid.get(inventory.servicePids.get(item.id) ?? -1);
      item.memMb = Math.round(proc?.m ?? 0);
      item.running = Boolean(proc);
      continue;
    }
    const sum = totals.get(item.programKey);
    item.memMb = Math.round(sum?.mb ?? 0);
    item.running = Boolean(sum);
    item.hasWindow = Boolean(sum?.window);
  }
}

/** @param managedServices services the user switched off here, so they stay listed and can be switched back. */
export async function runSystemScan(managedServices: string[] = []): Promise<SystemScanReport> {
  const startedAt = Date.now();
  const cfg = loadUserConfig();
  const catalog = getCacheCatalog();

  const watchedSvcNames = Array.from(
    new Set([
      ...allTargets().flatMap((t) => t.serviceNames),
      'amd3dvcacheSvc',
      'AsusFanControlService',
      'GameViewerService',
      'Razer Game Manager Service 3'
    ])
  );

  const cacheListPs = catalog
    .map((c) => `@{ Id='${c.id}'; Path='${c.path.replace(/'/g, "''")}' }`)
    .join(', ');
  const svcListPs = watchedSvcNames.map((s) => `'${s.replace(/'/g, "''")}'`).join(', ');

  const psScript = `
$ErrorActionPreference = 'SilentlyContinue'

${NT_PROBE}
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
$ioByName = @{}
foreach ($p in $p2List) {
  $now = $io2[$p.Id]
  $privMb[$p.Id] = if ($now) { $now[1] / 1MB } else { $p.WorkingSet64 / 1MB }
  if ($now -and $io1.ContainsKey($p.Id)) {
    if (-not $ioByName.ContainsKey($p.ProcessName)) { $ioByName[$p.ProcessName] = 0.0 }
    $ioByName[$p.ProcessName] += [math]::Max(0.0, $now[2] - $io1[$p.Id][2]) / 1MB / $ioSecs
  }
}
$deltaByName = @{}
foreach ($p in $p2List) {
  $d = 0.0
  if ($p1Map.ContainsKey($p.Id) -and $null -ne $p.CPU) {
    $d = [math]::Max(0.0, ($p.CPU - $p1Map[$p.Id]))
  }
  if (-not $deltaByName.ContainsKey($p.ProcessName)) { $deltaByName[$p.ProcessName] = 0.0 }
  $deltaByName[$p.ProcessName] += $d
}

# A CPU alert needs two readings in a row, so a one-off burst is not reported.
# Programs that can never raise an alert are not worth waiting four seconds for.
$skip = @(${[...cfg.whitelistProcesses, 'Idle', 'powershell', 'WmiPrvSE'].map(psq).join(', ')})
$hot = @($deltaByName.Keys | Where-Object { $skip -notcontains $_ -and ($deltaByName[$_] / 2.0) * 100.0 -ge ${cfg.cpuSpikeThresholdPct} })
$confirm = @{}
if ($hot.Count -gt 0) {
  $c1 = @{}
  foreach ($p in (Get-Process -Name $hot)) { if ($null -ne $p.CPU) { $c1[$p.Id] = $p.CPU } }
  $watch = [System.Diagnostics.Stopwatch]::StartNew()
  Start-Sleep -Seconds 4
  $c2 = @(Get-Process -Name $hot)
  $secs = $watch.Elapsed.TotalSeconds
  foreach ($p in $c2) {
    if (-not $confirm.ContainsKey($p.ProcessName)) { $confirm[$p.ProcessName] = 0.0 }
    if ($c1.ContainsKey($p.Id) -and $null -ne $p.CPU) { $confirm[$p.ProcessName] += [math]::Max(0.0, $p.CPU - $c1[$p.Id]) / $secs * 100.0 }
  }
}

$procGroups = @($p2List | Group-Object ProcessName | ForEach-Object {
  $nm = $_.Name
  $exe = ''
  foreach ($one in $_.Group) { if ($one.Path) { $exe = $one.Path; break } }
  # Version info is read once per program, not once per process.
  $ver = if ($exe) { [System.Diagnostics.FileVersionInfo]::GetVersionInfo($exe) } else { $null }
  $dSec = if ($deltaByName.ContainsKey($nm)) { $deltaByName[$nm] } else { 0.0 }
  [PSCustomObject]@{
    Name        = $nm
    Count       = $_.Count
    CpuDeltaPct = [math]::Round(($dSec / 2.0) * 100.0, 1)
    TotalCpuSec = [math]::Round(($_.Group | Measure-Object CPU -Sum).Sum, 1)
    WsMb        = [math]::Round(($_.Group | ForEach-Object { $privMb[$_.Id] } | Measure-Object -Sum).Sum, 1)
    IoMbps      = if ($ioByName.ContainsKey($nm)) { [math]::Round($ioByName[$nm], 1) } else { 0.0 }
    Handles     = [int](($_.Group | Measure-Object Handles -Sum).Sum)
    Path        = [string]$exe
    Company     = [string]$ver.CompanyName
    Description = [string]$ver.FileDescription
    HasWindow   = [bool]($_.Group | Where-Object { $_.MainWindowHandle -ne 0 })
    ConfirmPct  = if ($confirm.ContainsKey($nm)) { [math]::Round($confirm[$nm], 1) } else { $null }
  }
})

# 3. Hardware & Power baseline
$os  = Get-CimInstance Win32_OperatingSystem
$cpu = Get-CimInstance Win32_Processor | Select-Object -First 1
$gpus = @(Get-CimInstance Win32_VideoController)
# Remote-desktop and emulator tools add virtual adapters; a real card sits on the PCI bus.
$real = @($gpus | Where-Object { $_.PNPDeviceID -like 'PCI\\*' })
if (-not $real.Count) { $real = $gpus }
$mainGpu = ($real | Where-Object { $_.CurrentHorizontalResolution -gt 0 } | Select-Object -First 1)
if (-not $mainGpu) { $mainGpu = $real | Select-Object -First 1 }
$cDisk = Get-CimInstance Win32_LogicalDisk -Filter "DeviceID='C:'"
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
$svcsOut = @(Get-CimInstance Win32_Service | Where-Object { $watchSvcs -contains $_.Name } | ForEach-Object {
  [PSCustomObject]@{ Name=$_.Name; StartMode=$_.StartMode; State=$_.State }
})

# 5. Fast directory size scanner
function Get-FastDirInfo([string]$Path, [int]$TimeoutMs = 1100) {
  if (-not (Test-Path -LiteralPath $Path)) { return @{ SizeMb=0.0; Files=0 } }
  $sum = 0L; $cnt = 0
  $sw = [System.Diagnostics.Stopwatch]::StartNew()
  $st = New-Object System.Collections.Generic.Stack[string]
  $st.Push($Path)
  while ($st.Count -gt 0 -and $sw.ElapsedMilliseconds -lt $TimeoutMs) {
    $cur = $st.Pop()
    try {
      foreach ($f in [System.IO.Directory]::EnumerateFiles($cur)) {
        try { $sum += ([System.IO.FileInfo]$f).Length; $cnt++ } catch {}
      }
      foreach ($d in [System.IO.Directory]::EnumerateDirectories($cur)) { $st.Push($d) }
    } catch {}
  }
  return @{ SizeMb=[math]::Round($sum / 1MB, 1); Files=$cnt }
}

$cacheTargets = @(${cacheListPs})
$cachesOut = @($cacheTargets | ForEach-Object {
  $info = Get-FastDirInfo $_.Path 1100
  [PSCustomObject]@{ Id=$_.Id; SizeMb=$info.SizeMb; Files=$info.Files }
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
    uptimeHours           = [math]::Round(((Get-Date) - $os.LastBootUpTime).TotalHours, 2)
    processCount          = $p2List.Count
    handleCount           = [int](($p2List | Measure-Object Handles -Sum).Sum)
    dpcPct                = $dpcPct
    interruptPct          = $intPct
    powerSchemeLine       = $schemeLine
    pcieAspmAc            = Parse-PowerIdx $aspmRaw
    usbSuspendAc          = Parse-PowerIdx $usbRaw
    fastStartup           = if ($null -ne $hb) { [int]$hb } else { 1 }
    hasNvidiaVirtualAudio = $nvAudio
    animationsOn          = ((Get-ItemProperty 'HKCU:\\Control Panel\\Desktop\\WindowMetrics').MinAnimate -ne '0')
  }
  mem      = @($p2List | ForEach-Object { @{ i = $_.Id; p = [string]$_.Path; m = [math]::Round($privMb[$_.Id], 1); w = [bool]($_.MainWindowHandle -ne 0) } })
  procs    = $procGroups
  services = $svcsOut
  caches   = $cachesOut
}

Write-Output "===JSON_BEGIN==="
$payload | ConvertTo-Json -Depth 5 -Compress
Write-Output "===JSON_END==="
`;

  const [res, inventory] = await Promise.all([runPsReadOnly(psScript, 45000), runInventory(managedServices)]);
  const match = res.stdout.match(/===JSON_BEGIN===\s*([\s\S]*?)\s*===JSON_END===/);
  if (!match) {
    throw new Error(`体检探针未返回有效数据: ${res.stderr || res.stdout.slice(0, 300)}`);
  }

  const raw = JSON.parse(match[1]) as RawScanJson;
  const procMap = new Map<string, ProcessMetric>();
  for (const p of raw.procs || []) {
    procMap.set(p.Name.toLowerCase(), {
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
  attributeMemory(inventory, raw.mem || []);

  const svcMap = new Map<string, { StartMode: string; State: string }>();
  for (const s of raw.services || []) {
    svcMap.set(s.Name.toLowerCase(), { StartMode: s.StartMode, State: s.State });
  }

  const cacheSizeMap = new Map<string, { sizeMb: number; files: number }>();
  for (const c of raw.caches || []) {
    cacheSizeMap.set(c.Id, { sizeMb: c.SizeMb, files: c.Files });
  }

  const schemeGuidMatch = raw.hw.powerSchemeLine.match(/([0-9a-fA-F]{8}-[0-9a-fA-F-]{27})/);
  const powerSchemeGuid = schemeGuidMatch ? schemeGuidMatch[1].toLowerCase() : '';
  const isBalancedPlan =
    powerSchemeGuid === '381b4222-f694-41f0-9685-ff5bb260df2e' ||
    /平衡|Balanced/i.test(raw.hw.powerSchemeLine);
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
    let runningCount = 0;
    const starter = inventory.startup.find((i) => {
      if (i.source === 'service' || i.source === 'task' || !i.iconPath) return false;
      const p = i.iconPath.toLowerCase();
      return def.folder ? p.startsWith(`${def.folder.toLowerCase()}\\`) : def.processNames.some((pn) => p.endsWith(`\\${pn.toLowerCase()}.exe`));
    });
    const iconPath = starter?.iconPath || (def.folder
      ? allProcs.find((m) => m.path?.toLowerCase().startsWith(`${def.folder!.toLowerCase()}\\`))?.path
      : def.processNames.map((pn) => procMap.get(pn.toLowerCase())?.path).find(Boolean));
    if (def.folder) {
      const prefix = `${def.folder.toLowerCase()}\\`;
      for (const m of allProcs) if (m.path?.toLowerCase().startsWith(prefix)) runningCount += m.count;
    } else {
      for (const pn of def.processNames) runningCount += procMap.get(pn.toLowerCase())?.count || 0;
    }
    const activeServices: string[] = [];
    let installed = runningCount > 0;
    for (const sn of def.serviceNames) {
      const sv = svcMap.get(sn.toLowerCase());
      if (!sv) continue;
      installed = true;
      if (sv.State === 'Running') {
        // LightingService in Manual mode triggered on-demand by ArmouryCrateService with 0% CPU is benign
        if (!(sn === 'LightingService' && sv.StartMode === 'Manual')) activeServices.push(sn);
      }
      if (sn === 'AndrowsSvr' && sv.StartMode !== 'Disabled') activeServices.push(`${sn}(${sv.StartMode})`);
    }
    // A blocked program stays listed; anything else is only shown when this machine actually has it.
    if (!blocked && (def.folder || !installed)) return [];
    return [{
      key: def.key,
      label: def.label,
      category: def.category,
      processNames: def.processNames,
      serviceNames: def.serviceNames,
      runningCount,
      activeServices,
      memMb: Math.round(def.processNames.reduce((sum, pn) => sum + (procMap.get(pn.toLowerCase())?.wsMb || 0), 0)),
      hasWindow: def.processNames.some((pn) => procMap.get(pn.toLowerCase())?.hasWindow),
      iconPath,
      tray: hasTrayIcon(inventory.trayPaths, def.folder, def.processNames),
      blocked,
      isClean: runningCount === 0 && activeServices.length === 0,
      sideEffect: def.sideEffect,
      rollbackHint: def.rollbackHint
    }];
  });

  // Detect anomalies
  const whitelistSet = new Set(cfg.whitelistProcesses.map((w) => w.toLowerCase()));
  const anomalies: AnomalyItem[] = [];
  const seenAnomalyProcs = new Set<string>();

  for (const st of sealedTargets) {
    if (st.blocked && !st.isClean) {
      anomalies.push({
        id: `resurrect_${st.key}`,
        processName: st.processNames[0] || st.serviceNames[0] || st.key,
        reason: 'resurrected',
        severity: 'high',
        metricText:
          st.runningCount > 0
            ? `有 ${st.runningCount} 个进程又在运行`
            : `服务活跃: ${st.activeServices.join(', ')}`,
        title: `已拦住的程序又在运行：${st.label}`,
        description: `检测到 ${st.label} 再次运行，可能由系统更新或隐藏计划任务拉起。`,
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
    if (pm.handles >= cfg.handleLeakThreshold) {
      anomalies.push({
        id: `handle_${pm.name}`,
        processName: pm.name,
        reason: 'handle_leak',
        severity: 'high',
        metricText: `${pm.handles.toLocaleString()} 句柄`,
        title: `疑似内核句柄泄漏：${pm.name}`,
        description: `单个进程组句柄数达到 ${pm.handles.toLocaleString()}（阈值 ${cfg.handleLeakThreshold.toLocaleString()}），长期不处理会拖慢系统对象管理器。`,
        sideEffect: `仅结束当前异常进程 ${pm.name}（若为常驻助手请视情况关闭其自动更新或加入白名单）。`,
        rollbackHint: '重新打开对应软件即可恢复运行。',
        requiresAdmin: false,
        actionKind: 'kill_process',
        targetKey: pm.name
      });
      seenAnomalyProcs.add(lower);
    } else if (pm.cpuDeltaPct >= cfg.cpuSpikeThresholdPct && (pm.confirmPct ?? 0) >= cfg.cpuSpikeThresholdPct) {
      anomalies.push({
        id: `cpu_${pm.name}`,
        processName: pm.name,
        reason: 'cpu_spike',
        severity: 'medium',
        metricText: `单核 ${pm.confirmPct}%`,
        title: `后台高 CPU 波动：${pm.name}`,
        description: `连续两次采样都偏高（单核 ${pm.cpuDeltaPct}% → ${pm.confirmPct}%，内存 ${pm.wsMb} MB），且不在白名单里。`,
        sideEffect:
          lower === 'wetype_update'
            ? '仅重启微信输入法更新子进程，不影响打字本体（wetype_server）；根治建议在输入法内关闭自动更新。'
            : `结束当前高占用进程 ${pm.name}，若为你正在使用的工作程序请直接点击加入白名单。`,
        rollbackHint: '软件需要时会自动重新拉起或手动打开即可。',
        requiresAdmin: false,
        actionKind: 'kill_process',
        targetKey: pm.name
      });
      seenAnomalyProcs.add(lower);
    }
  }

  // Protected items & guardrails
  const getSvcRunning = (name: string) => svcMap.get(name.toLowerCase())?.State === 'Running';
  const getProcCount = (name: string) => procMap.get(name.toLowerCase())?.count || 0;

  const protectedItems: ProtectedItemStatus[] = [
    {
      id: 'prot_x3d',
      name: 'amd3dvcacheSvc',
      label: 'AMD 3D V-Cache 核心调度',
      kind: 'service',
      isRunning: getSvcRunning('amd3dvcacheSvc'),
      runningCount: getSvcRunning('amd3dvcacheSvc') ? 1 : 0,
      reason: '依赖 Windows 平衡电源计划停靠非 3D 缓存核心',
      lockedSystem: true
    },
    {
      id: 'prot_fan',
      name: 'AsusFanControlService',
      label: '华硕主板风扇温控服务',
      kind: 'service',
      isRunning: getSvcRunning('AsusFanControlService'),
      runningCount: getSvcRunning('AsusFanControlService') ? 1 : 0,
      reason: '保障机箱与水冷散热风扇曲线不退回默认',
      lockedSystem: true
    },
    {
      id: 'prot_gameviewer',
      name: 'GameViewer',
      label: 'UU 远程 (GameViewer)',
      kind: 'process',
      isRunning: getProcCount('GameViewer') > 0 || getSvcRunning('GameViewerService'),
      runningCount: getProcCount('GameViewer'),
      reason: '用户指定保留，保障随时无人值守远程连入',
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
        ? '检测到系统存在活动 NVIDIA 虚拟音频端点，关闭会导致输出静音'
        : 'AI 降噪与音频路由组件',
      lockedSystem: hardware.hasNvidiaVirtualAudio
    },
    {
      id: 'prot_razer',
      name: 'RazerAppEngine',
      label: '雷蛇外设驱动 (Synapse)',
      kind: 'process',
      isRunning: getProcCount('RazerAppEngine') > 0,
      runningCount: getProcCount('RazerAppEngine'),
      reason: '保障鼠标 DPI、回报率与按键映射生效',
      lockedSystem: false
    },
    {
      id: 'prot_wetype',
      name: 'wetype_server',
      label: '微信输入法核心进程',
      kind: 'process',
      isRunning: getProcCount('wetype_server') > 0,
      runningCount: getProcCount('wetype_server'),
      reason: '输入法主服务，任何清理都不触碰本体',
      lockedSystem: false
    }
  ];

  // Stratified Caches
  const caches: CacheItem[] = catalog.map((c) => {
    const stats = cacheSizeMap.get(c.id) || { sizeMb: 0, files: 0 };
    return {
      ...c,
      sizeMb: stats.sizeMb,
      fileCount: stats.files
    };
  });

  // Desktop Tunings
  const tunings: TuningItem[] = [
    {
      id: 'pcie_aspm',
      name: 'PCIe 链接状态电源管理 (ASPM)',
      description: '关闭交流电下 PCIe 总线省电降速，消除旗舰显卡 / NVMe / 万兆网卡唤醒微卡顿',
      currentValueLabel:
        hardware.pcieAspmAc === 0 ? '已关闭 (0 · 最优)' : hardware.pcieAspmAc === 1 ? '中等省电 (1)' : '最大省电 (2)',
      isOptimized: hardware.pcieAspmAc === 0,
      locked: false,
      sideEffect: '仅增加约 2–5W 待机功耗，对台式机无负面影响。',
      rollbackHint: '可在「更改记录」一键恢复为“中等省电 (1)”。',
      targetValue: 0
    },
    {
      id: 'usb_suspend',
      name: 'USB 选择性暂停',
      description: '禁止系统在空闲时暂停 USB 集线器供电，消除无线鼠标接收器 / 耳机 / 麦克风休眠卡顿',
      currentValueLabel: hardware.usbSuspendAc === 0 ? '已禁用 (0 · 最优)' : '已启用 (1)',
      isOptimized: hardware.usbSuspendAc === 0,
      locked: false,
      sideEffect: '几乎无额外功耗副作用，外设响应更稳。',
      rollbackHint: '可在「更改记录」一键恢复为“已启用 (1)”。',
      targetValue: 0
    },
    {
      id: 'fast_startup',
      name: 'Windows 快速启动 (Hiberboot)',
      description: '关闭“假关机”内核休眠机制，确保每次点击关机都彻底清空内核句柄与驱动缓存',
      currentValueLabel: hardware.fastStartup === 0 ? '已关闭 (0 · 真冷关机)' : '已开启 (1 · 假关机)',
      isOptimized: hardware.fastStartup === 0,
      locked: false,
      sideEffect: 'NVMe 固态下冷启动仅多花 1–2 秒，不影响睡眠/休眠功能。',
      rollbackHint: '可在「更改记录」将 HiberbootEnabled 恢复为 1。',
      targetValue: 0
    },
    {
      id: 'x3d_balanced_lock',
      name: hardware.isX3DCpu ? 'X3D 平衡电源计划' : 'Windows 平衡电源计划',
      description: hardware.isX3DCpu
        ? 'X3D 处理器需要“平衡”电源方案，核心调度服务才能正常工作，不要切到“卓越性能”'
        : '日常使用推荐“平衡”电源方案：需要时全速，空闲时降频省电',
      currentValueLabel: hardware.isBalancedPlan ? `${hardware.powerSchemeName}（健康锁定）` : `${hardware.powerSchemeName}（建议切回平衡）`,
      isOptimized: hardware.isBalancedPlan,
      locked: hardware.isBalancedPlan,
      sideEffect: '受保护项，保持平衡模式可避免跨 CCD 调度延迟。',
      rollbackHint: '系统原生默认方案。',
      targetValue: 0
    }
  ];

  const cores = os.cpus().length;
  const whitelisted = (n: string) => whitelistSet.has(n.toLowerCase());
  const processes: ProcessRow[] = allProcs
    .filter((p) => !['idle', 'powershell', 'memory compression'].includes(p.name.toLowerCase()))
    .map((p) => ({
      name: p.name,
      label: p.description || p.name,
      count: p.count,
      cpuPct: Math.round((p.cpuDeltaPct / cores) * 10) / 10,
      memMb: Math.round(p.wsMb),
      ioMbps: p.ioMbps || 0,
      // No readable path means it runs under an account we cannot touch.
      isSystem: !p.path || /^[a-z]:\\windows\\/i.test(p.path) || /^(iguard|electron)$/i.test(p.name),
      whitelisted: whitelisted(p.name),
      isProtected: isProtectedProgram(p.name)
    }));

  // Built-in entries already cover their programs, and blocked folders are listed as blocked.
  const covered = new Set(sealedTargets.flatMap((t) => t.processNames.map((n) => n.toLowerCase())));
  const blockedFolders = new Set(allTargets().filter((t) => t.folder && blockedKeys.has(t.key)).map((t) => t.folder!.toLowerCase()));
  const apps = discoverApps(allProcs, inventory.startup, cores, whitelistSet, inventory.trayPaths).filter(
    (a) => !blockedFolders.has(a.folder.toLowerCase()) && !a.processNames.some((n) => covered.has(n.toLowerCase()))
  );

  // Things the user told us to leave alone say so in the startup list too.
  for (const item of inventory.startup) {
    const exe = exeFromCommand(item.command).split('\\').pop()!.replace(/\.exe$/i, '').toLowerCase();
    if (whitelistSet.has(exe) || whitelistSet.has(item.name.toLowerCase())) item.caution = '在你的白名单里';
  }

  const alerts: SystemAlert[] = [];
  for (const d of inventory.disks) {
    if (d.health && d.health !== 'Healthy') {
      alerts.push({
        id: `disk_${d.name}`,
        severity: 'high',
        title: `硬盘状态异常：${d.name}`,
        description: `Windows 报告它的健康状态是 ${d.health}。请尽快备份重要文件，并考虑更换硬盘。`
      });
    }
  }
  if (hardware.cFreeGb < 20 || (raw.hw.cTotalGb > 0 && hardware.cFreeGb / raw.hw.cTotalGb < 0.08)) {
    alerts.push({
      id: 'low_space',
      severity: 'medium',
      title: `C 盘只剩 ${hardware.cFreeGb} GB`,
      description: '空间太少会影响系统更新和运行速度。可以在「空间清理」里查看哪些文件最占地方。'
    });
  }

  const history = recordMetrics({
    t: new Date().toISOString(),
    processCount: hardware.processCount,
    freeRamGb: hardware.freeRamGb,
    cFreeGb: hardware.cFreeGb,
    startupOn: inventory.startup.filter((i) => i.enabled).length
  }, inventory.ok);

  const topByCpu = [...allProcs]
    .filter((p) => p.name.toLowerCase() !== 'powershell')
    .sort((a, b) => b.cpuDeltaPct - a.cpuDeltaPct || b.totalCpuSec - a.totalCpuSec)
    .slice(0, 12);
  const topByHandles = [...allProcs].sort((a, b) => b.handles - a.handles).slice(0, 10);

  return {
    processes,
    apps,
    startup: inventory.startup,
    startupRead: inventory.ok,
    disks: inventory.disks,
    alerts,
    history,
    timestamp: new Date().toISOString(),
    scanDurationMs: Date.now() - startedAt,
    hardware,
    anomalies,
    sealedTargets,
    // Only what this machine actually has.
    protectedItems: protectedItems.filter((p) => p.isRunning || (p.kind === 'service' && svcMap.has(p.name.toLowerCase()))),
    caches,
    tunings,
    topByCpu,
    topByHandles
  };
}
