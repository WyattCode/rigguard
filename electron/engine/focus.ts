import fs from 'fs';
import path from 'path';
import { getDataDir, isProtectedProgram } from './config';
import { psq, runPsReadOnly } from './powershell';
import { writeFileAtomic } from './pathSafety';
import type { FocusState } from './types';

/**
 * Focus mode freezes the chosen programs and thaws them afterwards. Nothing is closed, so nothing
 * is lost. What was frozen is written to disk first, so a crash cannot leave programs stuck.
 */
const file = () => path.join(getDataDir(), 'focus.json');

const NEVER = new Set(['system', 'idle', 'explorer', 'dwm', 'csrss', 'winlogon', 'services', 'lsass', 'svchost', 'wininit', 'smss', 'fontdrvhost', 'sihost', 'ctfmon', 'isweep', 'iguard', 'electron', 'powershell', 'audiodg', 'wetype_server']);

const NATIVE = `
Add-Type -Namespace IG -Name Proc -MemberDefinition @'
[DllImport("ntdll.dll")] public static extern int NtSuspendProcess(IntPtr handle);
[DllImport("ntdll.dll")] public static extern int NtResumeProcess(IntPtr handle);
'@
`;

const parsePaused = (value: unknown): { paused: FocusState['paused']; complete: boolean } => {
  if (!Array.isArray(value)) return { paused: [], complete: false };
  let complete = true;
  const paused = value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') {
      complete = false;
      return [];
    }
    const { pid, started, name } = entry as { pid?: unknown; started?: unknown; name?: unknown };
    if (!Number.isInteger(pid) || (pid as number) <= 0 || typeof started !== 'string' || !/^\d+$/.test(started) || typeof name !== 'string' || !name) {
      complete = false;
      return [];
    }
    return [{ pid: pid as number, started, name }];
  });
  return { paused, complete };
};

export function focusState(): FocusState {
  try {
    const s = JSON.parse(fs.readFileSync(file(), 'utf8')) as Partial<FocusState> | null;
    if (!s || typeof s !== 'object' || Array.isArray(s)) return { active: true, paused: [], error: '专注状态文件格式无效，请手动检查仍被暂停的程序。' };
    const { paused, complete } = parsePaused(s.paused);
    const inconsistent = !complete || typeof s.active !== 'boolean' || (s.active && paused.length === 0);
    return {
      // Any valid paused entry means processes may still be frozen, even if the flag was written wrong.
      active: paused.length > 0 || inconsistent,
      ...(typeof s.since === 'string' ? { since: s.since } : {}),
      paused,
      ...(inconsistent ? { error: '专注状态文件不完整，请手动检查仍被暂停的程序；iSweep 不会假称已全部恢复。' } : {})
    };
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { active: false, paused: [] };
    return { active: true, paused: [], error: '无法读取专注状态文件，请手动检查仍被暂停的程序。' };
  }
}

export async function startFocus(names: string[]): Promise<FocusState> {
  const current = focusState();
  if (current.active) return current;
  const wanted = [...new Set(names.map((n) => n.trim()).filter((n) => n && !NEVER.has(n.toLowerCase()) && !isProtectedProgram(n)))];
  if (wanted.length === 0) return { active: false, paused: [] };

  // List first and persist, then freeze.
  const found = await runPsReadOnly(`
$ErrorActionPreference = 'SilentlyContinue'
Get-Process -Name @(${wanted.map((n) => `[WildcardPattern]::Escape(${psq(n)})`).join(', ')}) | Where-Object { $_.Path -and $_.Path -notlike "$env:windir\\*" } | ForEach-Object {
  Write-Output ("IG|{0}|{1}|{2}|{3}" -f $_.Id, $_.StartTime.Ticks, $_.ProcessName, $_.Path)
}
`);
  if (found.exitCode !== 0) {
    return { active: false, paused: [], error: found.stderr.trim() || `读取进程失败，退出代码 ${found.exitCode}` };
  }
  const rows = found.stdout
    .split(/\r?\n/)
    .filter((l) => l.startsWith('IG|'))
    .map((l) => {
      const [, pid, started, name, ...pathParts] = l.split('|');
      return { pid: Number(pid), started, name, path: pathParts.join('|') };
    });
  if (rows.some((row) => !Number.isInteger(row.pid) || row.pid <= 0 || !/^\d+$/.test(row.started) || !row.name || !row.path)) {
    return { active: false, paused: [], error: '读取到的进程数据不完整，未暂停任何程序。' };
  }
  const paths = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = row.name.toLowerCase();
    const seen = paths.get(key) ?? new Set<string>();
    seen.add(row.path.toLowerCase());
    paths.set(key, seen);
  }
  const ambiguous = [...paths].filter(([, seen]) => seen.size > 1).map(([name]) => name);
  if (ambiguous.length > 0) return { active: false, paused: [], error: `同名进程位于不同目录（${ambiguous.join('、')}），未暂停任何程序。` };
  const paused = rows.map(({ pid, started, name }) => ({ pid, started, name }));
  if (paused.length === 0) return { active: false, paused: [] };

  const state: FocusState = { active: true, since: new Date().toISOString(), paused };
  writeFileAtomic(file(), JSON.stringify(state));
  try {
    const res = await toggle(state, 'NtSuspendProcess');
    if (!res.ok) {
      return { ...state, error: res.failed.length > 0 ? `有 ${res.failed.length} 个程序未能暂停。` : `暂停程序时出错：${res.error ?? '未知错误'}` };
    }
  } catch (e) {
    return { ...state, error: `暂停程序时出错：${e instanceof Error ? e.message : String(e)}` };
  }
  return state;
}

export async function stopFocus(): Promise<FocusState> {
  const state = focusState();
  if (state.paused.length > 0) {
    const res = await toggle(state, 'NtResumeProcess');
    if (!res.ok) {
      // Keep the state file: the programs are still frozen and must be retried, including on next launch.
      return { ...state, active: true, error: res.failed.length > 0 ? `有 ${res.failed.length} 个程序未能恢复。` : `恢复程序时出错：${res.error ?? '未知错误'}` };
    }
    if (state.error) return { ...state, active: true, error: `${state.error} 可辨认的进程已尝试恢复，但文件仍保留。` };
  }
  if (state.error) return { ...state, active: true };
  fs.rmSync(file(), { force: true });
  return { active: false, paused: [] };
}

async function toggle(state: FocusState, call: 'NtSuspendProcess' | 'NtResumeProcess'): Promise<{ ok: boolean; failed: number[]; error?: string }> {
  // The start time guards against a process id that has since been reused.
  const targets = state.paused.filter((p) => Number.isInteger(p.pid) && /^\d+$/.test(p.started));
  const list = targets.map((p) => `@{ Id=${p.pid}; Started=${p.started} }`).join(', ');
  if (!list) return { ok: true, failed: [] };
  const res = await runPsReadOnly(`
$ErrorActionPreference = 'Stop'
${NATIVE}
$__failed = 0
foreach ($t in @(${list})) {
  try {
    $p = Get-Process -Id $t.Id -ErrorAction Stop
    if ($null -eq $p -or $p.StartTime.Ticks -ne $t.Started) {
      Write-Output ("IG_GONE={0}" -f $t.Id)
      continue
    }
    $r = [IG.Proc]::${call}($p.Handle)
    if ($r -ne 0) {
      $__failed++
      Write-Output ("IG_FAIL={0}:{1}" -f $t.Id, $r)
    } else {
      Write-Output ("IG_DONE={0}" -f $t.Id)
    }
  } catch {
    if ($_.FullyQualifiedErrorId -like 'NoProcessFoundForGivenId,*') {
      Write-Output ("IG_GONE={0}" -f $t.Id)
    } else {
      $__failed++
      Write-Output ("IG_FAIL={0}:QUERY" -f $t.Id)
      Write-Output ("IG_ERROR={0}" -f $_.Exception.Message)
    }
  }
}
if ($__failed -gt 0) { exit 1 }
Write-Output 'IG_OK'
`);
  const lines = res.stdout.split(/\r?\n/);
  const failed = lines
    .filter((l) => l.startsWith('IG_FAIL='))
    .map((l) => Number(l.slice('IG_FAIL='.length).split(':')[0]))
    .filter(Number.isFinite);
  const finished = new Set(
    lines.flatMap((line) => {
      const match = /^(?:IG_DONE|IG_GONE)=(\d+)$/.exec(line);
      return match ? [Number(match[1])] : [];
    })
  );
  // A missing process is safe to forget; an unreadable process is not proof of recovery.
  const complete = targets.every((p) => finished.has(p.pid));
  if (res.exitCode === 0 && lines.includes('IG_OK') && failed.length === 0 && complete) return { ok: true, failed: [] };
  const detail = lines
    .filter((l) => l.startsWith('IG_ERROR='))
    .map((l) => l.slice('IG_ERROR='.length))
    .join('；');
  return {
    ok: false,
    failed,
    error: res.stderr.trim() || detail || (res.exitCode !== 0 ? `PowerShell 退出代码 ${res.exitCode}` : '无法确认进程状态，请重试')
  };
}
