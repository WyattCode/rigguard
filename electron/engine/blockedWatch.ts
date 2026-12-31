import { isProtectedProgram, type SealedTargetDef } from './config';
import { runPsReadOnly } from './powershell';
import { NT_PROBE } from './scanner';
import { OPEN_WINDOWS_PROBE } from './windows';

/**
 * Follows the programs the user has blocked while iSweep sits in the tray. Opening one is fine and
 * is never remarked on; what matters is one that starts unasked, or stays behind after its window closed.
 */
export type WatchState = 'off' | 'open' | 'closing' | 'left' | 'starting' | 'back';

export interface Seen {
  running: boolean;
  window: boolean;
}

/**
 * One step of that. A program without a window is only spoken of when a second look finds it the
 * same: it may still be starting up, or on its way out.
 */
export function nextWatch(prev: WatchState | undefined, now: Seen): { state: WatchState; say: 'left' | 'back' | null } {
  if (!now.running) return { state: 'off', say: null };
  if (now.window) return { state: 'open', say: null };
  switch (prev) {
    case 'open':
      return { state: 'closing', say: null };
    case 'closing':
      return { state: 'left', say: 'left' };
    case 'left':
      return { state: 'left', say: null };
    case 'starting':
    case 'back':
      return { state: 'back', say: 'back' };
    default:
      return { state: 'starting', say: null };
  }
}

export interface WatchProc {
  name: string;
  exe: string;
  window: boolean;
}

/** Whether a process belongs to a blocked program: by its folder when that is known, else by name. */
export function belongsTo(def: Pick<SealedTargetDef, 'folder' | 'processNames'>, p: Pick<WatchProc, 'name' | 'exe'>): boolean {
  if (def.folder) return p.exe.toLowerCase().startsWith(`${def.folder.toLowerCase()}\\`);
  return def.processNames.some((n) => n.toLowerCase() === p.name.toLowerCase());
}

interface Row extends WatchProc {
  id: number;
  started: string;
  mb: number;
}

async function rowsOf(def: SealedTargetDef): Promise<Row[]> {
  const res = await runPsReadOnly(
    `
$ErrorActionPreference = 'SilentlyContinue'
${NT_PROBE}
${OPEN_WINDOWS_PROBE}
$rows = Get-ProcRows
foreach ($p in Get-Process) {
  $row = $rows[$p.Id]
  $mb = if ($row) { $row[1] / 1MB } else { $p.WorkingSet64 / 1MB }
  Write-Output ("R|{0}|{1}|{2}|{3}|{4}|{5}" -f $p.Id, $p.StartTime.Ticks, [math]::Round($mb), [int](Test-OpenWindow $p), $p.ProcessName, $p.Path)
}
`,
    30000
  );
  if (res.exitCode !== 0) throw new Error(res.stderr.trim() || `读取正在运行的程序失败，退出代码 ${res.exitCode}`);
  const lines = res.stdout.split(/\r?\n/).filter((l) => l.startsWith('R|'));
  // Windows always has processes: an empty list is a failed look, not a program that quit.
  if (lines.length === 0) throw new Error('读取正在运行的程序失败。');
  const eligible = lines
    .map((l) => {
      const [, id, started, mb, window, name, ...exeParts] = l.split('|');
      const exe = exeParts.join('|');
      const pid = Number(id);
      // PID 0 is the system Idle process and StartTime is unreadable for some system processes;
      // those rows are simply never kill targets (the start-time filter below drops them).
      if (!Number.isInteger(pid) || pid < 0 || (started !== '' && !/^\d+$/.test(started)) || !/^(?:0|[1-9]\d*)$/.test(mb) || (window !== '0' && window !== '1') || !name) {
        throw new Error('读取到的进程数据不完整。');
      }
      return { id: pid, started, mb: Number(mb), window: window === '1', name, exe };
    })
    .filter((r) => belongsTo(def, r) && !isProtectedProgram(r.name) && !/^[a-z]:\\windows\\/i.test(r.exe));
  if (!def.folder) {
    const paths = new Map<string, Set<string>>();
    for (const row of eligible) {
      const key = row.name.toLowerCase();
      const seen = paths.get(key) ?? new Set<string>();
      seen.add(row.exe.toLowerCase());
      paths.set(key, seen);
    }
    const ambiguous = [...paths].filter(([, seen]) => seen.size > 1).map(([name]) => name);
    if (ambiguous.length > 0) throw new Error(`同名进程位于不同目录（${ambiguous.join('、')}），无法安全监控或结束。`);
  }
  return eligible;
}

/** What a blocked program is doing right now, measured. */
export async function lookAt(def: SealedTargetDef): Promise<{ count: number; mb: number; window: boolean }> {
  const rows = await rowsOf(def);
  return { count: rows.length, mb: Math.round(rows.reduce((a, r) => a + r.mb, 0)), window: rows.some((r) => r.window) };
}

/** Ends what a blocked program left behind. Never touches it while it has a window open. */
export async function endLeftover(def: SealedTargetDef): Promise<{ window: boolean; ended: number; left: number }> {
  const rows = await rowsOf(def);
  if (rows.some((r) => r.window)) return { window: true, ended: 0, left: rows.length };
  // Processes whose start time cannot be read run with administrator rights and cannot be ended from here.
  const mine = rows.filter((r) => /^\d+$/.test(r.started));
  if (mine.length > 0) {
    // What is left is decided by the rows read again afterwards: a process that quit by itself, or
    // one we may not touch, is reported by its remaining count rather than by an error here.
    await runPsReadOnly(
      `
$ErrorActionPreference = 'SilentlyContinue'
foreach ($t in @(${mine.map((r) => `@{ Id=${r.id}; Started=${r.started} }`).join(', ')})) {
  $p = Get-Process -Id $t.Id
  if ($p -and $p.StartTime.Ticks -eq $t.Started) { Stop-Process -InputObject $p -Force }
}
Start-Sleep -Milliseconds 1500
`,
      30000
    );
  }
  const after = await rowsOf(def);
  return { window: false, ended: Math.max(0, rows.length - after.length), left: after.length };
}
