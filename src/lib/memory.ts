/**
 * The memory bar in the header: who holds the memory, how much can be given back, what is free.
 * Pure functions. The parts always add up to the installed memory.
 */
import type { ActionItem, MemoryRow, QuickFacts, SystemScanReport } from '../../electron/engine/types';
import { processIdentity } from '../../electron/engine/processIdentity';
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
  /** Path-qualified process identities, so equal names in different folders stay distinct. */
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
const identitiesInFolder = (report: SystemScanReport, key: string) =>
  /^[a-z]:\\/.test(key)
    ? report.processes
        .filter((p) => {
          const path = (p.path || p.iconPath || '').toLowerCase();
          return path === key || path.startsWith(`${key}\\`);
        })
        .map((p) => processIdentity(p.name, p.path || p.iconPath))
    : [];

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
  const known = new Set(names.map((n) => n.toLowerCase()));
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
function queuedPart(
  report: SystemScanReport,
  actions: ActionItem[],
  killPresent = actions.some((a) => a.kind === 'kill_process')
): Part {
  const names = new Set<string>();
  const keys = new Set<string>();
  let mb = 0;
  const add = (key: string, size: number, own: string[]) => {
    // Without a process/path identity an anonymous row cannot veto a kill. Omit it rather than double-count.
    if ((killPresent && own.length === 0) || keys.has(key) || own.some((n) => names.has(n))) return;
    keys.add(key);
    own.forEach((n) => names.add(n));
    mb += size;
  };
  const queuedStartupIds = new Set(
    actions.filter((a) => a.kind === 'set_startup' && a.payload.enable !== true).map((a) => String(a.payload.startupId))
  );
  for (const a of actions) {
    if (a.kind !== 'seal_target') continue;
    const t = target(report, String(a.payload.targetKey));
    if (!t || t.hasWindow) continue;
    const uncovered = 'folder' in t
      ? report.startup.filter((s) => t.startupIds.includes(s.id) && s.enabled && s.source === 'store').map((s) => s.id)
      : (t.startupEntries ?? []).filter((e) => !e.covered && e.enabled !== false).map((e) => e.id);
    // An uncovered startup entry needs its own queued action; otherwise the whole program is not
    // necessarily released by this seal action alone.
    if (uncovered.some((id) => !queuedStartupIds.has(id))) continue;
    const folder = 'folder' in t ? t.folder.toLowerCase() : '';
    const own = report.processes
      .filter((row) => {
        if (!t.processNames.some((name) => name.toLowerCase() === row.name.toLowerCase())) return false;
        const path = (row.path || row.iconPath || '').toLowerCase();
        return !folder || path.startsWith(`${folder}\\`);
      })
      .map((row) => processIdentity(row.name, row.path || row.iconPath));
    add(folder || t.key, t.memMb, own);
  }
  const startupGroups = new Map<string, Set<string>>();
  for (const a of actions) {
    if (a.kind !== 'set_startup' || a.payload.enable === true) continue;
    const item = report.startup.find((s) => s.id === a.payload.startupId);
    if (!item || item.source === 'service' || item.hasWindow) continue;
    const key = keyOf(item);
    const ids = startupGroups.get(key) ?? new Set<string>();
    ids.add(item.id);
    startupGroups.set(key, ids);
  }
  for (const [key, ids] of startupGroups) {
    const related = report.startup.filter((s) => keyOf(s) === key && s.enabled && s.source !== 'service');
    // Only a fully queued startup program can be counted as released. A single switched-off entry
    // does not make the whole program's memory recoverable while another entry remains enabled.
    if (related.length === 0 || !related.every((s) => ids.has(s.id))) continue;
    add(`startup:${key}`, Math.max(...related.map((s) => s.memMb)), related.flatMap((s) => identitiesInFolder(report, keyOf(s))));
  }
  for (const a of actions) {
    if (a.kind !== 'kill_process') continue;
    const name = String(a.payload.processName).toLowerCase();
    const path = String(a.payload.processPath || '').toLowerCase();
    const matches = report.processes.filter((p) => p.name.toLowerCase() === name);
    const row = path
      ? matches.find((p) => (p.path || p.iconPath || '').toLowerCase() === path)
      : matches.length === 1
        ? matches[0]
        : undefined;
    if (row) {
      const identity = processIdentity(row.name, row.path || row.iconPath);
      add(`proc:${identity}`, row.memMb, [identity]);
    }
  }
  return { mb, names: [...names] };
}

/** Someone has it open, and not starting it with Windows leaves it as it is: nothing is saved. */
const inUse = (p: PlanProgram) => p.hasWindow && p.actions.every((a) => a.kind === 'set_startup');

/** The list can name one program twice, as too busy and as starting with Windows; its memory counts once, and not at all if it is in `taken`. */
function partOf(
  programs: PlanProgram[],
  report: SystemScanReport,
  taken: string[] = [],
  killPresent = programs.some((p) => p.actions.some((a) => a.kind === 'kill_process'))
): Part {
  const names = new Set<string>();
  const gone = new Set(taken);
  let mb = 0;
  for (const p of programs) {
    if (inUse(p)) continue;
    const own = identitiesOf(p, report);
    if ((killPresent && own.length === 0) || own.some((n) => names.has(n) || gone.has(n))) continue;
    own.forEach((n) => names.add(n));
    mb += p.memMb;
  }
  return { mb, names: [...names] };
}

/** On the home page: what is ticked goes, the rest of the list could. */
export function splitByTicks(report: SystemScanReport, prefs: Prefs, choices: Choices): Split {
  const all = diagnose(report, prefs).groups.flatMap((g) => g.programs);
  const killPresent = all.some((p) => p.actions.some((a) => a.kind === 'kill_process'));
  const cut = partOf(all.filter((p) => isTicked(p, choices)), report, [], killPresent);
  return { save: partOf(all.filter((p) => !isTicked(p, choices)), report, cut.names, killPresent), cut, cutName: '将释放' };
}

/** On the other pages: what is on the to-do list goes, the rest of what a check would suggest could. */
export function splitByQueue(report: SystemScanReport, prefs: Prefs, actions: ActionItem[]): Split {
  const queued = new Set(actions.map((a) => a.id));
  const left = diagnose(report, prefs)
    .groups.flatMap((g) => g.programs)
    .filter((p) => !p.actions.every((a) => queued.has(a.id)));
  const killPresent = actions.some((a) => a.kind === 'kill_process') || left.some((p) => p.actions.some((a) => a.kind === 'kill_process'));
  const cut = queuedPart(report, actions, killPresent);
  return { save: partOf(left, report, cut.names, killPresent), cut, cutName: '将释放' };
}

/** After a run: programs whose startup was switched off hold their memory until the restart. */
export function splitAfterRun(report: SystemScanReport, prefs: Prefs, off: ReadonlySet<string>, offStartupIds?: ReadonlySet<string>): Split {
  const all = diagnose(report, prefs).groups.flatMap((g) => g.programs);
  const killPresent = all.some((p) => p.actions.some((a) => a.kind === 'kill_process'));
  const still = new Map<string, number>();
  for (const s of report.startup) {
    const selected = (item: typeof s) => offStartupIds ? offStartupIds.has(item.id) : off.has(keyOf(item));
    if (s.enabled || s.source === 'service' || s.hasWindow || !selected(s) || s.memMb < 1) continue;
    const key = keyOf(s);
    const related = report.startup.filter((item) => keyOf(item) === key && item.source !== 'service');
    // memMb is the whole program repeated on each entry, not a per-entry share. Count it only when
    // every related entry is off and covered by this result; a partial switch releases no whole-program estimate.
    if (related.some((item) => item.enabled || item.hasWindow || !selected(item))) continue;
    // An anonymous startup row cannot be reconciled with a kill row; omit its estimate conservatively.
    if (killPresent && identitiesInFolder(report, key).length === 0) continue;
    still.set(key, Math.max(still.get(key) ?? 0, s.memMb));
  }
  const cut = { mb: [...still.values()].reduce((a, b) => a + b, 0), names: [...still.keys()].flatMap((k) => identitiesInFolder(report, k)) };
  return { save: partOf(all, report, cut.names, killPresent), cut, cutName: '重启后释放' };
}

/** Before any check: what the last check suggested, by the memory it holds now. */
export function splitBySeen(rows: MemoryRow[], names: string[]): Split {
  const requested = names.map((entry) => {
    const value = entry.toLowerCase();
    const separator = value.lastIndexOf('|');
    return separator > 0 ? { path: value.slice(0, separator), name: value.slice(separator + 1) } : { name: value };
  });
  const pathsByName = new Map<string, Set<string>>();
  for (const row of rows) {
    const name = row.name.toLowerCase();
    const paths = pathsByName.get(name) ?? new Set<string>();
    paths.add(row.iconPath?.toLowerCase() ?? '');
    pathsByName.set(name, paths);
  }
  const matches = (row: MemoryRow) => {
    const name = row.name.toLowerCase();
    const path = row.iconPath?.toLowerCase();
    return requested.some((id) => id.name === name && (id.path ? id.path === path : (pathsByName.get(name)?.size ?? 0) <= 1));
  };
  // Sum by exact executable path, never by a display label or a whole drive folder: C:\\foo.exe and
  // C:\\bar.exe are different programs. Related processes can still veto one another when their
  // folder and label/about identity agree; that is conservative and cannot inflate the saving.
  const folderOf = (r: MemoryRow) => {
    const p = r.iconPath?.toLowerCase();
    return p && /^[a-z]:\\/.test(p) ? p.slice(0, p.lastIndexOf('\\')) : '';
  };
  const relatedKeys = (r: MemoryRow) => {
    const folder = folderOf(r);
    const keys = [`folder:${folder}|label:${r.label}`];
    if (r.about && !r.about.includes('组件')) keys.push(`folder:${folder}|about:${r.about}`);
    return keys;
  };
  const openRelated = new Set(rows.filter((r) => r.open).flatMap(relatedKeys));
  const systemRelated = new Set(rows.filter((r) => r.isSystem).flatMap(relatedKeys));
  const identity = (r: MemoryRow) => (r.iconPath ? `path:${r.iconPath.toLowerCase()}` : `process:${r.name.toLowerCase()}`);
  const groups = new Map<string, { seen: boolean; open: boolean; system: boolean; mb: number; names: string[]; related: Set<string> }>();
  for (const r of rows) {
    const key = identity(r);
    const g = groups.get(key) ?? { seen: false, open: false, system: false, mb: 0, names: [], related: new Set<string>() };
    g.seen ||= matches(r);
    g.open ||= Boolean(r.open);
    g.system ||= r.isSystem;
    g.mb += r.memMb;
    g.names.push(processIdentity(r.name, r.iconPath));
    for (const related of relatedKeys(r)) g.related.add(related);
    groups.set(key, g);
  }
  const mine = [...groups.values()].filter(
    (g) => g.seen && !g.open && !g.system && ![...g.related].some((key) => openRelated.has(key) || systemRelated.has(key))
  );
  return { save: { mb: mine.reduce((a, g) => a + g.mb, 0), names: mine.flatMap((g) => g.names) }, cut: NOTHING, cutName: '' };
}

/** Path-qualified process identities for everything a check would list. */
function identitiesOf(p: PlanProgram, report: SystemScanReport): string[] {
  const names = namesOf(p, report);
  const nameSet = new Set(names.map((n) => n.toLowerCase()));
  const keys = [p.programKey, ...(p.startKeys ?? [])].filter((k) => /^[a-z]:\\/.test(k)).map((k) => k.toLowerCase());
  const seal = p.actions.find((a) => a.kind === 'seal_target');
  const t = seal ? target(report, String(seal.payload.targetKey)) : undefined;
  const rows = report.processes.filter((row) => {
    const path = (row.path || row.iconPath || '').toLowerCase();
    const name = row.name.toLowerCase();
    const inKeys = keys.some((k) => path && (path === k || path.startsWith(`${k}\\`)));
    const kill = p.actions.some((a) => {
      if (a.kind !== 'kill_process' || String(a.payload.processName).toLowerCase() !== name) return false;
      const wanted = String(a.payload.processPath || '').toLowerCase();
      return wanted ? path === wanted : report.processes.filter((candidate) => candidate.name.toLowerCase() === name).length === 1;
    });
    const sealMatch = t && ('folder' in t
      ? Boolean(path && path.startsWith(`${t.folder.toLowerCase()}\\`))
      : t.processNames.some((n) => n.toLowerCase() === name));
    return nameSet.has(name) && (inKeys || kill || sealMatch);
  });
  if (rows.length === 0) return p.actions.some((a) => a.kind === 'kill_process') ? [] : names;
  return rows.map((row) => processIdentity(row.name, row.path || row.iconPath));
}

/** Process names behind everything a check would list, kept for the next time iSweep opens. */
export function suggestedNames(report: SystemScanReport, prefs: Prefs): string[] {
  return [...new Set(diagnose(report, prefs).groups.flatMap((g) => g.programs).flatMap((p) => identitiesOf(p, report)))];
}

export function memorySlices(facts: QuickFacts | null, rows: MemoryRow[], split: Split | null): Slice[] {
  if (!facts) return [];
  const free = facts.freeRamGb * 1024;
  const used = Math.max(0, facts.totalRamGb * 1024 - free);
  const save = split?.save ?? NOTHING;
  const cut = split?.cut ?? NOTHING;
  const named = new Set([...save.names, ...cut.names]);
  const top = byProgram(rows.filter((r) => !r.isSystem && !named.has(processIdentity(r.name, r.iconPath))))[0];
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
