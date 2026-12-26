/**
 * The startup page's list: one row per program, sorted into what can go, what should stay, services,
 * and what is already off. Pure functions, so the rules can be checked without the app.
 */
import type { StartupItem } from '../../electron/engine/types';
import { keyOf, leadOf, shouldKeep } from './diagnose';

export interface StartRow {
  key: string;
  name: string;
  publisher: string;
  about?: string;
  mb: number;
  /** Every entry of the program, for the details. */
  items: StartupItem[];
  /** The entries its switch acts on; empty when the program is protected. */
  main: StartupItem[];
  locked: boolean;
  caution?: string;
  running: boolean;
  runningUnknown: boolean;
  /** Switched off, yet still holding memory with no window open. */
  leftover: boolean;
}

export interface StartSections {
  can: StartRow[];
  /** Could go, but the user asked not to be told so again. */
  mine: StartRow[];
  keep: StartRow[];
  /** Protected: cannot be switched off at all. */
  fixed: StartRow[];
  services: StartRow[];
  off: StartRow[];
}

/** Makers whose services sit in another folder than the program they belong to. */
const FAMILIES: [RegExp, string][] = [
  [/\brazer/i, 'razer'],
  [/lghub|logitech/i, 'logitech'],
  [/\bicue|corsair/i, 'corsair'],
  [/steelseries/i, 'steelseries']
];
const familyOf = (i: StartupItem) => FAMILIES.find(([re]) => re.test(`${i.name} ${i.publisher} ${i.command}`))?.[1];

const LEFTOVER_MB = 50;

/** Cannot be switched: a protected entry that is on, or a store app whose state is set by policy. */
export const isFixed = (i: StartupItem) => i.locked && (i.enabled || i.source === 'store');

function toRow(key: string, items: StartupItem[], main: StartupItem[]): StartRow {
  const lead = leadOf(main);
  const locked = main.some(isFixed);
  const own = main.filter((i) => i.source !== 'service');
  // Entries of one program all carry the whole program's memory; services each carry their own.
  const mb = own.length > 0 ? Math.max(...own.map((i) => i.memMb)) : main.reduce((a, i) => a + i.memMb, 0);
  const running = main.some((i) => i.running);
  return {
    key,
    name: lead.label,
    publisher: lead.publisher || items.find((i) => i.publisher)?.publisher || '',
    about: lead.about || items.find((i) => i.about)?.about,
    mb,
    items: [...main, ...items.filter((i) => !main.includes(i))],
    main: locked ? [] : main,
    locked,
    caution: main.find((i) => i.caution)?.caution,
    running,
    runningUnknown: !running && main.some((i) => i.runningUnknown),
    leftover: own.length > 0 && own.every((i) => !i.enabled) && running && !own.some((i) => i.hasWindow) && mb >= LEFTOVER_MB
  };
}

export function startSections(startup: StartupItem[], alone: ReadonlySet<string> = new Set()): StartSections {
  const programs = new Map<string, StartupItem[]>();
  const add = (key: string, item: StartupItem) => {
    const list = programs.get(key);
    if (list) list.push(item);
    else programs.set(key, [item]);
  };
  const own = startup.filter((i) => i.source !== 'service');
  for (const i of own) add(keyOf(i), i);
  // A service joins the program it belongs to: the one in its folder, else the one of the same family.
  const homeOf = new Map<string, string>();
  for (const i of own) {
    const f = familyOf(i);
    if (f && i.enabled && !homeOf.has(f)) homeOf.set(f, keyOf(i));
  }
  for (const i of startup) {
    if (i.source !== 'service') continue;
    const f = familyOf(i);
    const key = keyOf(i);
    add(programs.has(key) ? key : (f && (homeOf.get(f) ?? `family:${f}`)) || key, i);
  }

  const out: StartSections = { can: [], mine: [], keep: [], fixed: [], services: [], off: [] };
  for (const [key, items] of programs) {
    const apps = items.filter((i) => i.source !== 'service');
    const on = apps.filter((i) => i.enabled);
    if (on.length > 0) {
      const row = toRow(key, items, on);
      const stay = row.caution || on.some((i) => shouldKeep(i.label, i.name, i.publisher, i.command));
      (row.locked ? out.fixed : stay ? out.keep : alone.has(key) ? out.mine : out.can).push(row);
      continue;
    }
    // The program itself is off; its services may still start, and are listed as what they are.
    if (apps.length > 0) out.off.push(toRow(key, apps, apps));
    const services = items.filter((i) => i.source === 'service');
    const live = services.filter((i) => i.enabled);
    const stopped = services.filter((i) => !i.enabled);
    if (live.length > 0) out.services.push(toRow(`${key}|service`, live, live));
    if (stopped.length > 0) out.off.push(toRow(`${key}|stopped`, stopped, stopped));
  }
  const bySize = (a: StartRow, b: StartRow) => b.mb - a.mb || a.name.localeCompare(b.name, 'zh-CN');
  out.can.sort(bySize);
  out.mine.sort(bySize);
  out.keep.sort(bySize);
  out.fixed.sort(bySize);
  out.services.sort(bySize);
  out.off.sort((a, b) => Number(b.leftover) - Number(a.leftover) || (a.leftover ? b.mb - a.mb : 0) || a.name.localeCompare(b.name, 'zh-CN'));
  return out;
}
