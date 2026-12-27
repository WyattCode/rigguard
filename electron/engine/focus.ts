import fs from 'fs';
import path from 'path';
import { getDataDir, isProtectedProgram } from './config';
import { psq, runPsReadOnly } from './powershell';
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

export function focusState(): FocusState {
  try {
    const s = JSON.parse(fs.readFileSync(file(), 'utf8')) as FocusState;
    return { active: Boolean(s.active), since: s.since, paused: Array.isArray(s.paused) ? s.paused : [] };
  } catch {
    return { active: false, paused: [] };
  }
}

export async function startFocus(names: string[]): Promise<FocusState> {
  if (focusState().active) return focusState();
  const wanted = names.filter((n) => !NEVER.has(n.toLowerCase()) && !isProtectedProgram(n));
  if (wanted.length === 0) return { active: false, paused: [] };

  // List first and persist, then freeze.
  const found = await runPsReadOnly(`
$ErrorActionPreference = 'SilentlyContinue'
Get-Process -Name @(${wanted.map((n) => `[WildcardPattern]::Escape(${psq(n)})`).join(', ')}) | Where-Object { $_.Path -and $_.Path -notlike "$env:windir\\*" } | ForEach-Object {
  Write-Output ("IG|{0}|{1}|{2}" -f $_.Id, $_.StartTime.Ticks, $_.ProcessName)
}
`);
  const paused = found.stdout
    .split(/\r?\n/)
    .filter((l) => l.startsWith('IG|'))
    .map((l) => {
      const [, pid, started, name] = l.split('|');
      return { pid: Number(pid), started, name };
    });
  if (paused.length === 0) return { active: false, paused: [] };

  const state: FocusState = { active: true, since: new Date().toISOString(), paused };
  fs.writeFileSync(file(), JSON.stringify(state), 'utf8');
  await toggle(state, 'NtSuspendProcess');
  return state;
}

export async function stopFocus(): Promise<FocusState> {
  const state = focusState();
  if (state.paused.length > 0) await toggle(state, 'NtResumeProcess');
  fs.rmSync(file(), { force: true });
  return { active: false, paused: [] };
}

async function toggle(state: FocusState, call: 'NtSuspendProcess' | 'NtResumeProcess'): Promise<void> {
  // The start time guards against a process id that has since been reused.
  const list = state.paused
    .filter((p) => Number.isInteger(p.pid) && /^\d+$/.test(p.started))
    .map((p) => `@{ Id=${p.pid}; Started=${p.started} }`)
    .join(', ');
  if (!list) return;
  await runPsReadOnly(`
$ErrorActionPreference = 'SilentlyContinue'
${NATIVE}
foreach ($t in @(${list})) {
  $p = Get-Process -Id $t.Id
  if ($p -and $p.StartTime.Ticks -eq $t.Started) { [void][IG.Proc]::${call}($p.Handle) }
}
`);
}
