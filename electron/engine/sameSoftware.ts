import { startupRef } from './inventory';
import type { StartupItem } from './types';
import type { SealedTargetDef } from './config';

const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** A task filter as blocking reads it: a whole folder, a task name pattern, or one exact task. */
const matchesTask = (filter: string, task: string) => {
  const f = filter.toLowerCase();
  const full = task.toLowerCase();
  const short = full.slice(full.lastIndexOf('\\') + 1);
  if (!/[*?]/.test(f)) return f.startsWith('\\') ? f === full : f === full || f === short;
  const pattern = new RegExp(`^${f.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i');
  return pattern.test(f.startsWith('\\') ? full : short);
};

/** Blocking the target already switches this entry off. */
const coveredByBlock = (def: SealedTargetDef, item: StartupItem) => {
  if (item.source === 'task') return def.taskFilters.some((f) => matchesTask(f, item.name));
  // Entries found on this computer when the program was first blocked.
  const ref = startupRef(item);
  if (
    ref &&
    def.startupRefs?.some(
      (r) => r.hive === ref.hive && r.sub === ref.sub && r.name.toLowerCase() === ref.name.toLowerCase()
    )
  ) return true;
  // Store app entries are named family\\task, which is how their registry path ends.
  if (item.source === 'store') return (def.uwpPaths || []).some((p) => p.toLowerCase().endsWith(`\\${item.name.toLowerCase()}`));
  if (item.source === 'run_user') return (def.startupRunNames || []).some((n) => n.toLowerCase() === item.name.toLowerCase());
  return false;
};

/** The startup entries that belong to a built-in program, so the two are shown as one. */
export function startupEntriesOf(def: SealedTargetDef, startup: StartupItem[]): { id: string; covered: boolean; enabled: boolean }[] {
  // 64-bit builds usually add "64" to the name, as CCleaner64.exe does.
  const exes = def.processNames.map((n) => n.toLowerCase()).flatMap((n) => [`\\${n}.exe`, `\\${n}64.exe`]);
  // Short names such as "ADU" say too little to be matched by name alone.
  const names = new Set(def.processNames.map(plain).filter((n) => n.length >= 8));
  return startup.flatMap((item) => {
    const covered = coveredByBlock(def, item);
    const command = item.command.toLowerCase();
    const short = item.name.slice(item.name.lastIndexOf('\\') + 1);
    const same = covered || exes.some((e) => command.includes(e)) || names.has(plain(short));
    return same ? [{ id: item.id, covered, enabled: item.enabled }] : [];
  });
}
