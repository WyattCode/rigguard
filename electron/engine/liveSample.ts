import os from 'node:os';
import { loadUserConfig } from './config';
import { runPsReadOnly } from './powershell';
import { NT_PROBE, toProcessRows } from './scanner';
import { OPEN_WINDOWS_PROBE } from './windows';
import type { LiveSample, MemoryRow, ProcessMetric } from './types';

/** How busy the whole processor was between two readings, 0-100. */
function cpuTimes(): { idle: number; total: number } {
  let idle = 0;
  let total = 0;
  for (const c of os.cpus()) {
    idle += c.times.idle;
    total += c.times.user + c.times.nice + c.times.sys + c.times.irq + c.times.idle;
  }
  return { idle, total };
}

/** What every program uses, measured over this many seconds; memory needs none. Reads only. */
async function readPrograms(seconds: number): Promise<ProcessMetric[]> {
  const res = await runPsReadOnly(`
$ErrorActionPreference = 'SilentlyContinue'
${NT_PROBE}
${OPEN_WINDOWS_PROBE}
$io1 = Get-ProcRows
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$c1 = @{}
foreach ($p in (Get-Process)) { if ($null -ne $p.CPU) { $c1[$p.Id] = $p.CPU } }
Start-Sleep -Seconds ${seconds}
$list = Get-Process
$io2 = Get-ProcRows
$secs = [math]::Max(0.5, $watch.Elapsed.TotalSeconds)
foreach ($g in ($list | Group-Object { $_.ProcessName + '|' + $_.Path })) {
  $cpu = 0.0; $mem = 0.0; $io = 0.0; $exe = ''; $win = 0
  foreach ($p in $g.Group) {
    if (-not $exe -and $p.Path) { $exe = $p.Path }
    if (Test-OpenWindow $p) { $win = 1 }
    if ($c1.ContainsKey($p.Id) -and $null -ne $p.CPU) { $cpu += [math]::Max(0.0, $p.CPU - $c1[$p.Id]) }
    $now = $io2[$p.Id]
    $mem += if ($now) { $now[1] / 1MB } else { $p.WorkingSet64 / 1MB }
    if ($now -and $io1.ContainsKey($p.Id)) { $io += [math]::Max(0.0, $now[2] - $io1[$p.Id][2]) / 1MB / $secs }
  }
  $ver = if ($exe) { [System.Diagnostics.FileVersionInfo]::GetVersionInfo($exe) } else { $null }
  Write-Output ("L\`t{0}\`t{1}\`t{2}\`t{3}\`t{4}\`t{5}\`t{6}\`t{7}\`t{8}" -f $g.Group[0].ProcessName, $g.Count, [math]::Round($cpu / $secs * 100.0, 1), [math]::Round($mem, 1), [math]::Round($io, 1), $exe, $win, $ver.CompanyName, $ver.FileDescription)
}
Write-Output 'L-END'
`, 30000);
  const lines = res.stdout.split(/\r?\n/);
  if (res.exitCode !== 0 || !lines.includes('L-END')) {
    throw new Error(`读取资源占用失败：${res.stderr || res.stdout.slice(0, 200) || `退出代码 ${res.exitCode}`}`);
  }
  // Windows always has processes: an empty list is a failed read, not an idle computer.
  const rows = lines.filter((l) => l.startsWith('L\t'));
  if (rows.length === 0) throw new Error('读取资源占用失败：没有进程数据。');

  return rows.map((l) => {
    const [, name, count, cpu, mem, io, exe, win, company, ...descParts] = l.split('\t');
    const num = (v: string) => Number(v);
    if (
      !name ||
      !/^[1-9]\d*$/.test(count) ||
      !Number.isFinite(num(cpu)) ||
      num(cpu) < 0 ||
      !Number.isFinite(num(mem)) ||
      num(mem) < 0 ||
      !Number.isFinite(num(io)) ||
      num(io) < 0 ||
      (win !== '0' && win !== '1')
    ) {
      throw new Error('读取到的资源数据不完整。');
    }
    return {
      name,
      count: num(count),
      cpuDeltaPct: num(cpu),
      totalCpuSec: 0,
      wsMb: num(mem),
      handles: 0,
      path: exe || undefined,
      hasWindow: win === '1',
      company: company || undefined,
      description: descParts.join('\t') || undefined,
      ioMbps: num(io)
    };
  });
}

const rowsOf = (procs: ProcessMetric[]) => toProcessRows(procs, new Set(loadUserConfig().whitelistProcesses.map((w) => w.toLowerCase())));

/** The memory each program holds, for the bar in the header before anything was checked. */
export async function memoryNow(): Promise<MemoryRow[]> {
  const procs = await readPrograms(0);
  const open = new Set(procs.filter((p) => p.hasWindow).map((p) => p.name));
  return rowsOf(procs).map(({ name, label, memMb, isSystem, iconPath, about }) => ({ name, label, memMb, isSystem, iconPath, about, open: open.has(name) }));
}

/**
 * "It is slow right now": three seconds of what every program is using, without the rest of a check.
 * Reads only; nothing is changed.
 */
export async function sampleNow(): Promise<LiveSample> {
  const before = cpuTimes();
  const procs = await readPrograms(3);
  const after = cpuTimes();
  const span = after.total - before.total;
  return {
    at: new Date().toISOString(),
    cpuPct: span > 0 ? Math.round((1 - (after.idle - before.idle) / span) * 100) : 0,
    memPct: Math.round((1 - os.freemem() / os.totalmem()) * 100),
    processes: rowsOf(procs)
  };
}
