/**
 * What the last changes did once Windows had been signed in to again. Read-only, and only the programs
 * iSweep switched off are looked at: opening the app still does not check the computer.
 */
import { findTarget, type SealedTargetDef } from './config';
import { listSnapshots } from './executor';
import { exeFromCommand, runInventory } from './inventory';
import { startupEntriesOf } from './sameSoftware';
import { runPsReadOnly } from './powershell';
import { NT_PROBE } from './scanner';
import { OPEN_WINDOWS_PROBE } from './windows';
import type { BootEffect, BootWait, SnapshotRecord, StartupItem } from './types';

const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
/** Programs are still starting for a while after sign-in; measuring earlier would flatter the result. */
const SETTLE_MS = 2 * 60 * 1000;

/** One program iSweep switched off, as it was before. */
export interface Change {
  name: string;
  /** Its startup entries that were turned off. */
  items: StartupItem[];
  /** Set when it was also stopped from running in the background. */
  target?: SealedTargetDef;
  beforeMb: number;
}

export interface Proc {
  path: string;
  name: string;
  mb: number;
  window: boolean;
}

const isStartupItem = (value: unknown): value is StartupItem => {
  if (!value || typeof value !== 'object') return false;
  const item = value as Partial<StartupItem>;
  return (
    typeof item.id === 'string' &&
    typeof item.name === 'string' &&
    typeof item.label === 'string' &&
    typeof item.command === 'string' &&
    typeof item.source === 'string' &&
    typeof item.enabled === 'boolean' &&
    (item.programKey === undefined || typeof item.programKey === 'string') &&
    (item.memMb === undefined || (typeof item.memMb === 'number' && Number.isFinite(item.memMb)))
  );
};

/** Programs changed after `since` and before this sign-in, one entry per program. */
export function changesToReport(
  snapshots: SnapshotRecord[],
  since: number,
  signedInAt: number,
  target: (key: string) => SealedTargetDef | undefined = findTarget
): Change[] {
  const from = Math.max(since, signedInAt - WEEK_MS);
  const recent = snapshots
    .filter((s) => !s.restored && !Number.isNaN(Date.parse(s.timestamp)) && Date.parse(s.timestamp) > from && Date.parse(s.timestamp) < signedInAt)
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp));

  const changes = new Map<string, Change>();
  const add = (change: Change, entry: StartupItem) => {
    if (!change.items.some((i) => i.id === entry.id)) change.items.push(entry);
    // Entries of one program hold the same processes, so the largest figure is the program's.
    change.beforeMb = Math.max(change.beforeMb, entry.memMb || 0);
  };
  // Oldest first, so switching something back on here afterwards takes it out again.
  for (const snap of recent) {
    if (!Array.isArray(snap.items)) continue;
    const items = snap.items.filter((i) => !i.restored && !i.failed && i.execution !== 'failed');
    for (const item of items) {
      if (item.kind !== 'seal_target') continue;
      const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
      const def = target(String(payload.targetKey || ''));
      if (!def) continue;
      const before = (item.prevState as { before?: { mb?: unknown; startup?: unknown } } | undefined)?.before;
      const change: Change = {
        name: def.label,
        items: [],
        target: def,
        beforeMb: typeof before?.mb === 'number' && Number.isFinite(before.mb) ? before.mb : 0
      };
      // The startup entries that blocking switches off by itself have no change of their own.
      const beforeEntries = Array.isArray(before?.startup) ? before.startup.filter(isStartupItem) : [];
      for (const entry of beforeEntries) add(change, entry);
      // A startup disable recorded before the seal is the same program, not a second effect.
      const folder = def.folder?.toLowerCase();
      const owners = [...changes.entries()].filter(([, existing]) =>
        existing.target?.key === def.key ||
        existing.items.some((entry) => beforeEntries.some((beforeEntry) => beforeEntry.id === entry.id)) ||
        (existing.items.length > 0 && startupEntriesOf(def, existing.items).length > 0) ||
        Boolean(folder && existing.items.some((entry) => entry.programKey?.toLowerCase() === folder))
      );
      if (owners.length > 0) {
        const [, existing] = owners[0];
        for (const entry of change.items) add(existing, entry);
        existing.beforeMb = Math.max(existing.beforeMb, change.beforeMb);
        // Aliases can have produced separate keys before the seal identified them as one program.
        for (const [key, duplicate] of owners.slice(1)) {
          for (const entry of duplicate.items) add(existing, entry);
          existing.beforeMb = Math.max(existing.beforeMb, duplicate.beforeMb);
          changes.delete(key);
        }
        existing.name = def.label;
        existing.target = def;
      } else changes.set(`target:${def.key}`, change);
    }
    for (const item of items) {
      if (item.kind !== 'set_startup') continue;
      const payload = item.payload && typeof item.payload === 'object' ? item.payload : {};
      const entry = (item.prevState as { item?: unknown } | undefined)?.item;
      if (!isStartupItem(entry)) continue;
      if (payload.enable !== false) {
        // The user switched it back on here: nothing was saved, and it did not come back by itself.
        for (const [key, change] of changes) {
          change.items = change.items.filter((i) => i.id !== entry.id);
          if (change.items.length === 0 && !change.target) changes.delete(key);
        }
        continue;
      }
      if (!entry.enabled) continue;
      // An entry of a blocked program is the same program, not a second one.
      const owner = [...changes.values()].find(
        (c) => c.target && (startupEntriesOf(c.target, [entry]).length > 0 || (c.target.folder && c.target.folder.toLowerCase() === entry.programKey))
      );
      const key = entry.programKey || entry.id.toLowerCase();
      const change = owner ?? changes.get(key) ?? { name: entry.label, items: [], beforeMb: 0 };
      if (!owner) changes.set(key, change);
      add(change, entry);
    }
  }
  return [...changes.values()];
}

// These run other people's code, so finding one running says nothing about a particular program.
const HOST_RE = /\\(svchost|rundll32|regsvr32|dllhost|conhost|cmd|powershell|pwsh|wscript|cscript|mshta|msiexec|explorer)\.exe$/;

/** The processes that belong to one program, found the same way the check counts its memory. */
function processesOf(change: Change, procs: Proc[]): Proc[] {
  const folders = new Set<string>();
  const exes = new Set<string>();
  const names = new Set((change.target?.processNames ?? []).map((n) => n.toLowerCase()));
  if (change.target?.folder) folders.add(change.target.folder.toLowerCase());
  for (const item of change.items) {
    const exe = exeFromCommand(item.command).toLowerCase();
    // A service only ever stood for its own process, not for the app around it.
    if (item.source !== 'service' && item.programKey) folders.add(item.programKey);
    else if (/^[a-z]:\\.+\.exe$/.test(exe) && !HOST_RE.test(exe)) exes.add(exe);
  }
  return procs.filter((p) => {
    const at = p.path.toLowerCase();
    return names.has(p.name.toLowerCase()) || exes.has(at) || [...folders].some((f) => at === f || at.startsWith(`${f}\\`));
  });
}

export function summarize(changes: Change[], enabledIds: ReadonlySet<string>, procs: Proc[]): Omit<BootEffect, 'signedInAt' | 'since'> {
  const effect = { startupOff: 0, beforeMb: 0, nowMb: 0, back: [] as string[] };
  const counted = new Set<Proc>();
  for (const change of changes) {
    const mine = processesOf(change, procs);
    // On again (by itself or by hand elsewhere: we cannot tell), or a blocked program running with no window anyone opened.
    const back = change.items.some((i) => enabledIds.has(i.id)) || Boolean(change.target && mine.length > 0 && !mine.some((p) => p.window));
    if (back) effect.back.push(change.name);
    // Services are not part of the home page's count of startup programs.
    else if (change.items.some((i) => i.source !== 'service')) effect.startupOff++;
    effect.beforeMb += change.beforeMb;
    for (const p of mine) {
      if (counted.has(p)) continue;
      counted.add(p);
      effect.nowMb += p.mb;
    }
  }
  effect.beforeMb = Math.round(effect.beforeMb);
  effect.nowMb = Math.round(effect.nowMb);
  return effect;
}

/** When this session began, and what is running in it. */
async function sample(): Promise<{ signedInAt: number; procs: Proc[] } | null> {
  const res = await runPsReadOnly(
    `
$ErrorActionPreference = 'SilentlyContinue'
${NT_PROBE}
${OPEN_WINDOWS_PROBE}
$rows = Get-ProcRows
$session = (Get-Process -Id $PID).SessionId
# With fast startup the machine's uptime survives a shutdown, so go by when this session's shell started.
$shell = @(Get-Process -Name sihost, explorer | Where-Object { $_.SessionId -eq $session -and $_.StartTime } | Sort-Object StartTime)
$since = if ($shell.Count) { ([DateTimeOffset]$shell[0].StartTime).ToUnixTimeMilliseconds() } else { 0 }
$procs = @(foreach ($p in Get-Process) {
  $row = $rows[$p.Id]
  @{ path=[string]$p.Path; name=$p.ProcessName; mb=$(if ($row) { $row[1] / 1MB } else { $p.WorkingSet64 / 1MB }); window=[bool](Test-OpenWindow $p) }
})
Write-Output '===FX_BEGIN==='
@{ signedInAt=$since; procs=$procs } | ConvertTo-Json -Depth 3 -Compress
Write-Output '===FX_END==='
`,
    30000
  );
  if (res.exitCode !== 0) return null;
  const match = res.stdout.match(/===FX_BEGIN===\s*([\s\S]*?)\s*===FX_END===/);
  if (!match) return null;
  try {
    const raw: unknown = JSON.parse(match[1]);
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
    const value = raw as { signedInAt?: unknown; procs?: unknown };
    if (
      typeof value.signedInAt !== 'number' ||
      !Number.isFinite(value.signedInAt) ||
      value.signedInAt <= 0 ||
      !Array.isArray(value.procs)
    ) {
      return null;
    }
    const procs: Proc[] = [];
    for (const entry of value.procs) {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return null;
      const p = entry as { path?: unknown; name?: unknown; mb?: unknown; window?: unknown };
      if (
        (p.path !== undefined && p.path !== null && typeof p.path !== 'string') ||
        typeof p.name !== 'string' ||
        !p.name ||
        typeof p.mb !== 'number' ||
        !Number.isFinite(p.mb) ||
        p.mb < 0 ||
        typeof p.window !== 'boolean'
      ) {
        return null;
      }
      procs.push({ path: typeof p.path === 'string' ? p.path : '', name: p.name, mb: p.mb, window: p.window });
    }
    return { signedInAt: value.signedInAt, procs };
  } catch {
    return null;
  }
}

/** Changes that have not been told about yet, or the ones told earlier in this same session. */
export function sinceFor(signedInAt: number, seenAt: number, seenSince: number): number {
  return Math.abs(signedInAt - seenAt) < 2000 ? seenSince : seenAt;
}

/**
 * Null when there is nothing to tell, or when the computer could not be read.
 * seenAt and seenSince are the sign-in last reported on and the point it counted from, so opening the
 * app again before the next sign-in shows the same report instead of losing it.
 */
export async function bootEffect(seenAt: number, seenSince: number): Promise<BootEffect | BootWait | null> {
  const snapshots = listSnapshots();
  // Cheap first look, so an ordinary start-up runs nothing at all.
  if (changesToReport(snapshots, Math.min(seenAt, seenSince), Date.now()).length === 0) return null;
  const now = await sample();
  if (!now) return null;
  const since = sinceFor(now.signedInAt, seenAt, seenSince);
  const changes = changesToReport(snapshots, since, now.signedInAt);
  if (changes.length === 0) return null;
  const settled = now.signedInAt + SETTLE_MS;
  if (Date.now() < settled) return { waitMs: settled - Date.now() };
  const inventory = await runInventory([]);
  if (!inventory.ok) return null;
  const enabled = new Set(inventory.startup.filter((s) => s.enabled).map((s) => s.id));
  return { ...summarize(changes, enabled, now.procs), signedInAt: new Date(now.signedInAt).toISOString(), since };
}
