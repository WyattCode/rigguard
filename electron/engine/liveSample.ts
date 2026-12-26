import os from 'node:os';
import { loadUserConfig } from './config';
import { runPsReadOnly } from './powershell';
import { NT_PROBE, toProcessRows } from './scanner';
import type { LiveSample, ProcessMetric } from './types';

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

/**
 * "It is slow right now": three seconds of what every program is using, without the rest of a check.
 * Reads only; nothing is changed.
 */
export async function sampleNow(): Promise<LiveSample> {
  const before = cpuTimes();
  const res = await runPsReadOnly(`
$ErrorActionPreference = 'SilentlyContinue'
${NT_PROBE}
$io1 = Get-ProcRows
$watch = [System.Diagnostics.Stopwatch]::StartNew()
$c1 = @{}
foreach ($p in (Get-Process)) { if ($null -ne $p.CPU) { $c1[$p.Id] = $p.CPU } }
Start-Sleep -Seconds 3
$list = Get-Process
$io2 = Get-ProcRows
$secs = [math]::Max(0.5, $watch.Elapsed.TotalSeconds)
foreach ($g in ($list | Group-Object ProcessName)) {
  $cpu = 0.0; $mem = 0.0; $io = 0.0; $exe = ''
  foreach ($p in $g.Group) {
    if (-not $exe -and $p.Path) { $exe = $p.Path }
    if ($c1.ContainsKey($p.Id) -and $null -ne $p.CPU) { $cpu += [math]::Max(0.0, $p.CPU - $c1[$p.Id]) }
    $now = $io2[$p.Id]
    $mem += if ($now) { $now[1] / 1MB } else { $p.WorkingSet64 / 1MB }
    if ($now -and $io1.ContainsKey($p.Id)) { $io += [math]::Max(0.0, $now[2] - $io1[$p.Id][2]) / 1MB / $secs }
  }
  $ver = if ($exe) { [System.Diagnostics.FileVersionInfo]::GetVersionInfo($exe) } else { $null }
  Write-Output ("L\`t{0}\`t{1}\`t{2}\`t{3}\`t{4}\`t{5}\`t{6}\`t{7}" -f $g.Name, $g.Count, [math]::Round($cpu / $secs * 100.0, 1), [math]::Round($mem, 1), [math]::Round($io, 1), $exe, $ver.CompanyName, $ver.FileDescription)
}
Write-Output 'L-END'
`, 30000);
  const after = cpuTimes();
  const lines = res.stdout.split(/\r?\n/);
  if (!lines.includes('L-END')) throw new Error(`没有读到程序占用: ${res.stderr || res.stdout.slice(0, 200)}`);

  const procs: ProcessMetric[] = lines
    .filter((l) => l.startsWith('L\t'))
    .map((l) => {
      const [, name, count, cpu, mem, io, exe, company, description] = l.split('\t');
      return {
        name,
        count: Number(count),
        cpuDeltaPct: Number(cpu),
        totalCpuSec: 0,
        wsMb: Number(mem),
        handles: 0,
        path: exe || undefined,
        company: company || undefined,
        description: description || undefined,
        ioMbps: Number(io)
      };
    });
  const span = after.total - before.total;
  return {
    at: new Date().toISOString(),
    cpuPct: span > 0 ? Math.round((1 - (after.idle - before.idle) / span) * 100) : 0,
    memPct: Math.round((1 - os.freemem() / os.totalmem()) * 100),
    processes: toProcessRows(procs, new Set(loadUserConfig().whitelistProcesses.map((w) => w.toLowerCase())))
  };
}
