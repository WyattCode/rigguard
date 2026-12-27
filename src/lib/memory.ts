/**
 * The memory bar in the header: who holds the memory, how much can be given back, what is free.
 * Pure functions. The parts always add up to the installed memory.
 */
import type { ActionItem, MemoryRow, QuickFacts, SystemScanReport } from '../../electron/engine/types';
import { diagnose, isTicked, keyOf, type Choices, type PlanProgram, type Prefs } from './diagnose';

export interface Slice {
  key: string;
  name: string;
  mb: number;
  /** other: everything not named; prog: the biggest program; save: could be given back; cut: chosen to go; free. */
  kind: 'other' | 'prog' | 'save' | 'cut' | 'free';
  /** Nothing to measure: only the name is shown. */
  bare?: boolean;
}

interface Part {
  mb: number;
  /** Lower-case process names, so a program is not drawn a second time as the biggest one. */
  names: string[];
}

export interface Split {
  save: Part;
  cut: Part;
  cutName: string;
}

const NOTHING: Part = { mb: 0, names: [] };
const lower = (list: string[]) => list.map((n) => n.toLowerCase());

/** Processes that run from a program's folder; a key that is not a path matches nothing. */
const inFolder = (report: SystemScanReport, key: string) =>
  /^[a-z]:\\/.test(key) ? report.processes.filter((p) => p.iconPath && (p.iconPath.toLowerCase() === key || p.iconPath.toLowerCase().startsWith(`${key}\\`))).map((p) => p.name.toLowerCase()) : [];

/** One row for each program, biggest first, however many processes with different names it runs. */
function byProgram(rows: MemoryRow[]): MemoryRow[] {
  const all = new Map<string, MemoryRow>();
  for (const r of rows) {
    const had = all.get(r.label);
    all.set(r.label, had ? { ...(had.memMb >= r.memMb ? had : r), memMb: had.memMb + r.memMb } : r);
  }
  return [...all.values()].sort((a, b) => b.memMb - a.memMb);
}

/**
 * Running programs that the page does not list already, biggest first.
 * `names` are process names known to belong to what is listed. A description says it is the same program
 * only when it is about one program: "a component by this maker" fits everything that maker sells.
 */
export function otherPrograms(rows: MemoryRow[], listed: { key: string; name: string; about?: string }[], names: string[] = []): MemoryRow[] {
  const known = new Set(names);
  const inList = (r: MemoryRow) => {
    const path = r.iconPath?.toLowerCase();
    return known.has(r.name.toLowerCase()) || listed.some((b) => b.name === r.label || (b.about && b.about === r.about && !b.about.includes('组件')) || (path && /^[a-z]:\\/.test(b.key) && (path === b.key || path.startsWith(`${b.key}\\`))));
  };
  return byProgram(rows.filter((r) => !r.isSystem && !inList(r))).filter((r) => r.memMb >= 10);
}

const target = (report: SystemScanReport, key: string) => report.apps.find((a) => a.key === key) ?? report.sealedTargets.find((t) => t.key === key);

/** The processes behind one row of the plan. */
export function namesOf(p: PlanProgram, report: SystemScanReport): string[] {
  return [
    ...p.actions.flatMap((a) => (a.kind === 'kill_process' ? lower([String(a.payload.processName)]) : a.kind === 'seal_target' ? lower(target(report, String(a.payload.targetKey))?.processNames ?? []) : [])),
    ...[p.programKey, ...(p.keys ?? []), ...(p.startKeys ?? [])].flatMap((k) => inFolder(report, k))
  ];
}

/** What waits on the to-do list; one program reached in two ways counts once. */
function queuedPart(report: SystemScanReport, actions: ActionItem[]): Part {
  const names = new Set<string>();
  const keys = new Set<string>();
  let mb = 0;
  const add = (key: string, size: number, own: string[]) => {
    if (keys.has(key) || own.some((n) => names.has(n))) return;
    keys.add(key);
    own.forEach((n) => names.add(n));
    mb += size;
  };
  for (const a of actions) {
    if (a.kind !== 'seal_target') continue;
    const t = target(report, String(a.payload.targetKey));
    if (t) add('folder' in t ? t.folder.toLowerCase() : t.key, t.memMb, lower(t.processNames));
  }
  for (const a of actions) {
    if (a.kind !== 'set_startup' || a.payload.enable === true) continue;
    const item = report.startup.find((s) => s.id === a.payload.startupId);
    if (item && item.source !== 'service' && !item.hasWindow) add(keyOf(item), item.memMb, inFolder(report, keyOf(item)));
  }
  for (const a of actions) {
    if (a.kind !== 'kill_process') continue;
    const row = report.processes.find((p) => p.name.toLowerCase() === String(a.payload.processName).toLowerCase());
    if (row) add(`proc:${row.name.toLowerCase()}`, row.memMb, [row.name.toLowerCase()]);
  }
  return { mb, names: [...names] };
}

/** Someone has it open, and not starting it with Windows leaves it as it is: nothing is saved. */
const inUse = (p: PlanProgram) => p.hasWindow && p.actions.every((a) => a.kind === 'set_startup');

/** The list can name one program twice, as too busy and as starting with Windows; its memory counts once, and not at all if it is in `taken`. */
function partOf(programs: PlanProgram[], report: SystemScanReport, taken: string[] = []): Part {
  const names = new Set<string>();
  const gone = new Set(taken);
  let mb = 0;
  for (const p of programs) {
    if (inUse(p)) continue;
    const own = namesOf(p, report);
    if (own.some((n) => names.has(n) || gone.has(n))) continue;
    own.forEach((n) => names.add(n));
    mb += p.memMb;
  }
  return { mb, names: [...names] };
}

/** On the home page: what is ticked goes, the rest of the list could. */
export function splitByTicks(report: SystemScanReport, prefs: Prefs, choices: Choices): Split {
  const all = diagnose(report, prefs).groups.flatMap((g) => g.programs);
  const cut = partOf(all.filter((p) => isTicked(p, choices)), report);
  return { save: partOf(all.filter((p) => !isTicked(p, choices)), report, cut.names), cut, cutName: '将释放' };
}

/** On the other pages: what is on the to-do list goes, the rest of what a check would suggest could. */
export function splitByQueue(report: SystemScanReport, prefs: Prefs, actions: ActionItem[]): Split {
  const cut = queuedPart(report, actions);
  const queued = new Set(actions.map((a) => a.id));
  const left = diagnose(report, prefs)
    .groups.flatMap((g) => g.programs)
    .filter((p) => !p.actions.some((a) => queued.has(a.id)));
  return { save: partOf(left, report, cut.names), cut, cutName: '将释放' };
}

/** After a run: programs whose startup was switched off hold their memory until the restart. */
export function splitAfterRun(report: SystemScanReport, prefs: Prefs, off: ReadonlySet<string>): Split {
  const still = new Map<string, number>();
  for (const s of report.startup) if (!s.enabled && s.source !== 'service' && !s.hasWindow && off.has(keyOf(s)) && s.memMb >= 1) still.set(keyOf(s), Math.max(still.get(keyOf(s)) ?? 0, s.memMb));
  const cut = { mb: [...still.values()].reduce((a, b) => a + b, 0), names: [...still.keys()].flatMap((k) => inFolder(report, k)) };
  const all = diagnose(report, prefs).groups.flatMap((g) => g.programs);
  return { save: partOf(all, report, cut.names), cut, cutName: '重启后释放' };
}

/** Before any check: what the last check suggested, by the memory it holds now. */
export function splitBySeen(rows: MemoryRow[], names: string[]): Split {
  const seen = new Set(names);
  const mine = rows.filter((r) => !r.open && seen.has(r.name.toLowerCase()));
  return { save: { mb: mine.reduce((a, r) => a + r.memMb, 0), names: mine.map((r) => r.name.toLowerCase()) }, cut: NOTHING, cutName: '' };
}

/** Process names behind everything a check would list, kept for the next time iSweep opens. */
export function suggestedNames(report: SystemScanReport, prefs: Prefs): string[] {
  return [...new Set(diagnose(report, prefs).groups.flatMap((g) => g.programs).flatMap((p) => namesOf(p, report)))];
}

export function memorySlices(facts: QuickFacts | null, rows: MemoryRow[], split: Split | null): Slice[] {
  if (!facts) return [];
  const free = facts.freeRamGb * 1024;
  const used = Math.max(0, facts.totalRamGb * 1024 - free);
  const save = split?.save ?? NOTHING;
  const cut = split?.cut ?? NOTHING;
  const named = new Set([...save.names, ...cut.names]);
  const top = byProgram(rows.filter((r) => !r.isSystem && !named.has(r.name.toLowerCase())))[0];
  // The figures were read a moment apart; whatever they disagree by belongs to "everything else".
  const other = Math.max(0, used - (top?.memMb ?? 0) - save.mb - cut.mb);
  const list: Slice[] = [
    { key: 'other', name: top ? '系统和其他程序' : '已用', mb: other, kind: 'other' },
    { key: 'prog', name: top?.label ?? '', mb: top?.memMb ?? 0, kind: 'prog' },
    // Beside what is about to go, "可释放" reads like the same thing twice.
    { key: 'save', name: cut.mb >= 20 ? '另可释放' : '可释放', mb: save.mb, kind: 'save' },
    { key: 'cut', name: split?.cutName ?? '', mb: cut.mb, kind: 'cut' },
    { key: 'free', name: '可用', mb: free, kind: 'free' }
  ];
  // Every part gets room for its label, so a handful of MB would look like far more than it is.
  return list.filter((s) => s.mb >= (s.kind === 'save' || s.kind === 'cut' ? 20 : 1));
}
