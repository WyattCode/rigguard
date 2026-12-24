/**
 * Turns a scan into the home page's verdict: one main cause, and the few things worth doing about it.
 * Pure functions, so the rules can be checked without the app.
 */
import type { ActionItem, CacheItem, StartupItem, SystemAlert, SystemScanReport } from '../../electron/engine/types';
import { anomalyToAction, blockToAction, cacheToAction, startupToAction } from './actions';

/**
 * Things people expect to be running even though they never open them. Switching one off "works" and
 * then something quietly breaks (no sync, no remote access, no database), so they are never suggested.
 */
const KEEP_RE =
  /输入法|wetype|sogou|搜狗|pinyin|onedrive|dropbox|坚果云|nutstore|icloud|google ?drive|百度网盘|阿里云盘|syncthing|resilio|clash|v2ray|sing-box|shadowsocks|vpn|tailscale|zerotier|wireguard|forticlient|dingtalk|钉钉|企业微信|wxwork|feishu|飞书|\blark\b|teams|todesk|sunlogin|向日葵|teamviewer|anydesk|rustdesk|gameviewer|uu远程|vnc|1password|bitwarden|keepass|lastpass|snipaste|pixpin|ditto|powertoys|everything|translucenttb|utools|quicker|autohotkey|listary|docker|postgres|mysql|mariadb|mongo|redis|sql ?server|vmware|virtualbox|nginx|apache|tomcat|ollama/i;

/** Chat and meeting apps sit in the tray waiting for messages; stopping one means missing them. */
const CHAT_RE = /微信|wechat|weixin|腾讯会议|wemeet|voov|telegram|discord|slack|whatsapp|skype|[\\/](qq|tim)\.exe/i;
// Names too short or too ordinary to search for inside a path, so they must match exactly.
const CHAT_NAMES = new Set(['qq', 'qqnt', 'tim', 'signal', 'line', 'zoom']);

export const shouldKeep = (...texts: string[]) => {
  const all = texts.join(' ');
  return KEEP_RE.test(all) || CHAT_RE.test(all) || texts.some((t) => CHAT_NAMES.has(t.toLowerCase()));
};

export type PlanKind = 'runaway' | 'background' | 'startup';

export interface PlanProgram {
  id: string;
  name: string;
  memMb: number;
  running: boolean;
  /** Startup programs folded into this row, on top of programKey. */
  startKeys?: string[];
  runningUnknown?: boolean;
  hasWindow: boolean;
  /** Lower-case program folder, shared between the startup and background views of one program. */
  programKey: string;
  /** Every key this program goes by, for matching what the user decided before. */
  keys?: string[];
  iconPath?: string;
  note?: string;
  /** Listed but not ticked: the user may be using it, so choosing it is up to them. */
  optional?: boolean;
  actions: ActionItem[];
}

export interface PlanGroup {
  kind: PlanKind;
  programs: PlanProgram[];
}

export type Cause = 'disk' | 'runaway' | 'memory' | 'space' | 'startup' | 'background' | 'fewStartup' | 'none';

export interface Advice {
  id: 'restart' | 'ram' | 'ssd' | 'power' | 'animations';
  text: string;
  button?: string;
}

export interface MemorySplit {
  total: number;
  used: number;
  boot: number;
  back: number;
  free: number;
}

export interface Diagnosis {
  cause: Cause;
  headline: string;
  sub: string;
  groups: PlanGroup[];
  cleanActions: ActionItem[];
  cleanMb: number;
  memory: MemorySplit;
  /** Distinct programs that start by themselves at sign-in. */
  startCount: number;
  startKeys: string[];
  advice: Advice[];
  alerts: SystemAlert[];
  /** Busy programs left out because the user asked not to hear about them. */
  hiddenRunaway: number;
}

const POWER_SAVER = 'a1841308-3541-4fab-bc81-f71556f20b4a';
const keyOf = (s: StartupItem) => s.programKey || s.id.toLowerCase();

/** Enabled startup entries that are not services, grouped into programs. */
function startPrograms(startup: StartupItem[]): Map<string, StartupItem[]> {
  const programs = new Map<string, StartupItem[]>();
  for (const item of startup) {
    if (!item.enabled || item.source === 'service') continue;
    const list = programs.get(keyOf(item));
    if (list) list.push(item);
    else programs.set(keyOf(item), [item]);
  }
  return programs;
}

export interface BootProgram {
  key: string;
  name: string;
  /** Memory it holds right now; 0 when it is not running. */
  mb: number;
  iconPath?: string;
}

/** Programs that start by themselves at sign-in, biggest first: what the startup bars are drawn from. */
export function bootPrograms(report: SystemScanReport): BootProgram[] {
  return [...startPrograms(report.startup)]
    .map(([key, items]) => ({ key, name: items[0].label, mb: Math.max(...items.map((i) => i.memMb)), iconPath: items[0].iconPath }))
    .sort((a, b) => b.mb - a.mb || a.name.localeCompare(b.name, 'zh-CN'));
}

const trayNote = (tray: boolean | undefined) =>
  tray === false ? undefined : tray ? '有托盘图标，可能在用' : '不确定你是否在用';

/** The programs the check would block: running unseen, coming back by themselves, safe to stop. */
function backgroundPrograms(report: SystemScanReport): PlanProgram[] {
  const found: PlanProgram[] = report.apps
    .filter((a) => a.runningCount > 0 && !a.hasWindow && !a.caution && a.memMb >= 50)
    .filter((a) => !shouldKeep(a.label, a.publisher, a.folder, ...a.processNames, ...a.serviceNames))
    .map((a) => ({
      id: a.key,
      name: a.label,
      memMb: a.memMb,
      running: true,
      hasWindow: false,
      programKey: a.folder.toLowerCase(),
      iconPath: a.iconPath,
      note: trayNote(a.tray) || a.publisher || a.folder,
      optional: a.tray !== false,
      actions: [blockToAction(a)]
    }));
  for (const t of report.sealedTargets) {
    if (t.isClean) continue;
    // Something the user already blocked that is running again is always offered.
    const back = report.anomalies.find((an) => an.reason === 'resurrected' && an.targetKey === t.key);
    if (!back && (t.blocked || t.hasWindow || shouldKeep(t.label, ...t.processNames, ...t.serviceNames))) continue;
    found.push({
      id: t.key,
      name: t.label,
      memMb: t.memMb,
      running: t.runningCount > 0,
      hasWindow: t.hasWindow,
      programKey: `builtin:${t.key}`,
      iconPath: t.iconPath,
      note: back ? (t.hasWindow ? '拦住过，现在开着窗口' : '拦住过，现在又在运行') : trayNote(t.tray),
      optional: back ? t.hasWindow : t.tray !== false,
      actions: [back ? anomalyToAction(back) : blockToAction(t)]
    });
  }
  return found.sort((a, b) => b.memMb - a.memMb);
}

/** What the user told earlier checks. Keys are programKeys, which stay the same from scan to scan. */
export interface Prefs {
  /** Unticked or switched back on before: listed, never ticked in advance. */
  kept: ReadonlySet<string>;
  /** "Don't suggest this again": not listed at all. */
  ignored: ReadonlySet<string>;
}

export const NO_PREFS: Prefs = { kept: new Set(), ignored: new Set() };

/**
 * Built-in programs are known by name, their startup entries by install folder. This ties the two
 * together: they are listed once, and what the user decided about one holds for the other.
 */
function aliasesOf(report: SystemScanReport): Map<string, Set<string>> {
  const aliases = new Map<string, Set<string>>();
  const link = (a: string, b: string) => aliases.set(a, (aliases.get(a) ?? new Set<string>()).add(b));
  for (const t of report.sealedTargets) {
    const own = new Set((t.startupEntries ?? []).map((e) => e.id));
    for (const s of report.startup) {
      if (!own.has(s.id)) continue;
      link(`builtin:${t.key}`, keyOf(s));
      link(keyOf(s), `builtin:${t.key}`);
    }
  }
  return aliases;
}

const honour = (list: PlanProgram[], prefs: Prefs, aliases: Map<string, Set<string>>): PlanProgram[] =>
  list
    .map((p) => ({ ...p, keys: [p.programKey, ...(aliases.get(p.programKey) ?? [])] }))
    .filter((p) => !p.keys.some((k) => prefs.ignored.has(k)))
    .map((p) => (p.keys.some((k) => prefs.kept.has(k)) ? { ...p, optional: true, note: '你上次保留了它' } : p));

/** One protected, driver or must-keep entry vetoes the whole program. */
const vetoed = (items: StartupItem[]) => items.some((i) => i.locked || i.caution || shouldKeep(i.label, i.name, i.publisher, i.command));

/**
 * A program offered for blocking takes its own startup entries along, so it is not listed a second
 * time under startup. Entries the block does not reach are switched off next to it.
 */
function absorbStartup(background: PlanProgram[], programs: Map<string, StartupItem[]>, report: SystemScanReport, aliases: Map<string, Set<string>>) {
  const taken = new Set(background.map((b) => b.programKey));
  for (const b of background) {
    const target = report.sealedTargets.find((t) => `builtin:${t.key}` === b.programKey);
    if (!target) continue;
    const covered = new Set((target.startupEntries ?? []).filter((e) => e.covered).map((e) => e.id));
    for (const key of aliases.get(b.programKey) ?? []) {
      const items = programs.get(key);
      if (!items || taken.has(key) || vetoed(items)) continue;
      taken.add(key);
      b.startKeys = [...(b.startKeys ?? []), key];
      b.actions = [...b.actions, ...items.filter((i) => !covered.has(i.id)).map(startupToAction)];
    }
  }
  return taken;
}

export function diagnose(report: SystemScanReport, prefs: Prefs = NO_PREFS): Diagnosis {
  const hw = report.hardware;
  const programs = startPrograms(report.startup);
  const background = backgroundPrograms(report);
  const aliases = aliasesOf(report);
  const blockedKeys = absorbStartup(background, programs, report, aliases);

  const startup: PlanProgram[] = [];
  for (const [key, items] of programs) {
    if (blockedKeys.has(key)) continue;
    if (vetoed(items)) continue;
    const first = items[0];
    startup.push({
      id: `boot:${key}`,
      name: first.label,
      memMb: Math.max(...items.map((i) => i.memMb)),
      running: items.some((i) => i.running),
      runningUnknown: items.every((i) => i.runningUnknown),
      hasWindow: items.some((i) => i.hasWindow),
      programKey: key,
      iconPath: first.iconPath,
      note: first.publisher || undefined,
      actions: items.map(startupToAction)
    });
  }
  startup.sort((a, b) => b.memMb - a.memMb || a.name.localeCompare(b.name, 'zh-CN'));

  // Ending a process cannot be undone and loses unsaved work, so these are never ticked in advance.
  // Windows' own processes are not offered at all.
  const runaway: PlanProgram[] = report.anomalies
    .filter((a) => a.reason !== 'resurrected' && !report.processes.find((p) => p.name === a.processName)?.isSystem)
    .map((a) => {
      const row = report.processes.find((p) => p.name === a.processName);
      return {
        id: a.id,
        name: row?.label || a.processName,
        memMb: row?.memMb ?? 0,
        running: true,
        hasWindow: false,
        programKey: `proc:${a.processName.toLowerCase()}`,
        note: a.metricText,
        optional: true,
        actions: [anomalyToAction(a)]
      };
    });

  // The memory figures below still count every program: ignoring one does not make it lighter.
  const shownRunaway = honour(runaway, prefs, aliases);
  const shownBackground = honour(background, prefs, aliases);
  const shownStartup = honour(startup, prefs, aliases);
  const hiddenRunaway = runaway.length - shownRunaway.length;
  const hidden = hiddenRunaway + background.length - shownBackground.length + startup.length - shownStartup.length;

  const groups: PlanGroup[] = (
    [
      { kind: 'runaway', programs: shownRunaway },
      { kind: 'background', programs: shownBackground },
      { kind: 'startup', programs: shownStartup }
    ] as PlanGroup[]
  ).filter((g) => g.programs.length > 0);

  // Memory: program figures are private memory, so whatever is left (shared pages, drivers,
  // cache, what the user opened) belongs to "in use". The four parts always add up.
  const total = hw.totalRamGb * 1024;
  const free = hw.freeRamGb * 1024;
  const inUse = Math.max(0, total - free);
  const bootByKey = new Map<string, number>();
  for (const s of report.startup) {
    if (!s.enabled || blockedKeys.has(keyOf(s))) continue;
    bootByKey.set(keyOf(s), Math.max(bootByKey.get(keyOf(s)) ?? 0, s.memMb));
  }
  let boot = [...bootByKey.values()].reduce((a, b) => a + b, 0);
  let back = background.reduce((a, b) => a + b.memMb, 0);
  if (boot + back > inUse && boot + back > 0) {
    const k = inUse / (boot + back);
    boot *= k;
    back *= k;
  }
  const memory: MemorySplit = { total, used: Math.max(0, inUse - boot - back), boot, back, free };

  const cleanable: CacheItem[] = report.caches.filter((c) => c.tier === 'safe' && !c.requiresAdmin && c.sizeMb >= 1);
  const cleanMb = cleanable.reduce((a, c) => a + c.sizeMb, 0);
  const cleanActions = cleanMb >= 100 ? cleanable.map(cacheToAction) : [];

  const startCount = programs.size;
  const disk = report.alerts.find((a) => a.id.startsWith('disk_'));
  const lowSpace = report.alerts.some((a) => a.id === 'low_space');
  // The verdict speaks only for what is ticked; optional programs are the user's call.
  const sure = shownBackground.filter((b) => !b.optional);
  const sureStartup = shownStartup.filter((b) => !b.optional);
  const suggestions = sureStartup.length + sure.length;
  const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;

  let cause: Cause;
  let headline: string;
  let sub: string;
  if (disk) {
    cause = 'disk';
    headline = '硬盘出问题了，先备份重要文件';
    sub = disk.description;
  } else if (shownRunaway.length > 0) {
    cause = 'runaway';
    headline = shownRunaway.length === 1 ? `${shownRunaway[0].name} 占用一直偏高` : `有 ${shownRunaway.length} 个程序占用一直偏高`;
    sub = '结束会丢掉没保存的内容，默认没有勾选。';
  } else if (total > 0 && free / total < 0.15) {
    cause = 'memory';
    headline = '内存快用满了';
    sub = `${Math.round(hw.totalRamGb)} GB 内存只剩 ${gb(free)} 可用。`;
  } else if (lowSpace) {
    cause = 'space';
    headline = `C 盘快满了，只剩 ${Math.round(hw.cFreeGb)} GB`;
    sub = 'C 盘太满会影响系统更新和运行速度。';
  } else if (suggestions >= 3 && startCount >= 3) {
    cause = 'startup';
    // Only claim they are a burden when the memory they hold says so.
    const heavy = [...sureStartup, ...sure].reduce((a, p) => a + p.memMb, 0) >= 500;
    headline = `开机时有 ${startCount} 个程序自动启动`;
    sub = heavy
      ? '它们开机后一直占着内存。'
      : `其中 ${suggestions} 个不必开机启动。`;
  } else if (sure.length > 0) {
    cause = 'background';
    headline = `有 ${sure.length} 个程序一直在后台运行`;
    sub = '它们没有打开窗口，一直占着内存。';
  } else if (sureStartup.length > 0) {
    cause = 'fewStartup';
    headline = `有 ${sureStartup.length} 个程序不必开机就启动`;
    sub = '软件不卸载，要用时手动打开。';
  } else if (shownBackground.length > 0) {
    cause = 'background';
    headline = `有 ${shownBackground.length} 个程序在后台运行`;
    sub = '默认没有勾选。';
  } else if (shownStartup.length > 0) {
    cause = 'fewStartup';
    headline = `有 ${shownStartup.length} 个开机启动项`;
    sub = '默认没有勾选。';
  } else {
    cause = 'none';
    // Saying nothing was found would be untrue while some are being left out on request.
    headline = hidden > 0 ? '没有别的需要处理的' : '没有发现拖慢电脑的东西';
    sub = hidden > 0 ? `你选了「别再建议」的 ${hidden} 个程序没有算在里面。` : '';
  }

  const advice: Advice[] = [];
  if (hw.uptimeHours >= 24 * 7) {
    advice.push({ id: 'restart', text: `已经 ${Math.floor(hw.uptimeHours / 24)} 天没有重启。`, button: '现在重启' });
  }
  if (hw.totalRamGb <= 8.5 && total > 0 && free / total < 0.35) {
    advice.push({ id: 'ram', text: `这台电脑只有 ${Math.round(hw.totalRamGb)} GB 内存，网页开多了会吃紧，加内存最管用。` });
  }
  if (report.disks.some((d) => d.system && d.mediaType === 'HDD')) {
    advice.push({ id: 'ssd', text: 'Windows 装在机械硬盘上，换固态硬盘提速最明显。' });
  }
  if (hw.powerSchemeGuid === POWER_SAVER) {
    advice.push({ id: 'power', text: '电脑现在是节能模式。', button: '打开电源设置' });
  }
  if (hw.totalRamGb <= 8.5 && hw.animationsOn) {
    advice.push({ id: 'animations', text: '关掉 Windows 动画效果，老电脑操作会快一些。', button: '打开动画设置' });
  }

  return {
    cause,
    headline,
    sub,
    groups,
    cleanActions,
    cleanMb,
    memory,
    startCount,
    startKeys: [...programs.keys()],
    advice,
    alerts: report.alerts,
    hiddenRunaway
  };
}

/** What the user has ticked or unticked by hand; anything not in here follows its default. */
export type Choices = Record<string, boolean>;

export const isTicked = (p: PlanProgram, choices: Choices) => choices[p.id] ?? !p.optional;

/** Every startup program that dealing with this row switches off. */
export const startKeysOf = (p: PlanProgram) => [p.programKey, ...(p.startKeys ?? [])];

/** What the ticked programs add up to, for the "after" panel and the button. */
export function planOf(d: Diagnosis, choices: Choices, clean: boolean) {
  const chosen = d.groups.map((g) => ({ kind: g.kind, programs: g.programs.filter((p) => isTicked(p, choices)) })).filter((g) => g.programs.length > 0);
  const programs = chosen.flatMap((g) => g.programs.map((p) => ({ ...p, kind: g.kind })));
  const stopping = new Set(programs.filter((p) => p.kind !== 'runaway').flatMap(startKeysOf));
  return {
    groups: chosen,
    actions: [...programs.flatMap((p) => p.actions), ...(clean ? d.cleanActions : [])],
    /** Freed as soon as the programs are stopped. */
    freedNowMb: programs.filter((p) => p.kind !== 'startup').reduce((a, p) => a + p.memMb, 0),
    startAfter: d.startCount - d.startKeys.filter((k) => stopping.has(k)).length,
    /** Ticked rows of the list, plus the cleaning if chosen. */
    things: chosen.length + (clean && d.cleanActions.length > 0 ? 1 : 0)
  };
}

export interface Outcome {
  done: { program: PlanProgram; kind: PlanKind; what: string }[];
  missed: { program: PlanProgram; why: string }[];
  /** Keys of the programs that will no longer start or run by themselves. */
  off: Set<string>;
  /** Ids of the actions that did not take. */
  failed: string[];
}

/**
 * What a finished run really changed, read from the computer. A program dropping off the list
 * of suggestions proves nothing: it may only have gone quiet for the moment.
 */
export function outcomeOf(groups: PlanGroup[], before: SystemScanReport, after: SystemScanReport): Outcome {
  const stillOn = new Set(after.startup.filter((s) => s.enabled).map((s) => s.id));
  const running = new Set(after.processes.map((p) => p.name.toLowerCase()));
  const out: Outcome = { done: [], missed: [], off: new Set(), failed: [] };

  for (const { kind, programs } of groups) {
    for (const program of programs) {
      const done = (what: string) => out.done.push({ program, kind, what });
      const missed = (why: string) => out.missed.push({ program, why });
      if (kind === 'startup') {
        const left = program.actions.filter((a) => stillOn.has(String(a.payload.startupId)));
        out.failed.push(...left.map((a) => a.id));
        const count = program.actions.length - left.length;
        if (count === 0) missed('关掉后再检查，它仍然是开机启动。可以在这个软件自己的设置里关。');
        else if (count < program.actions.length) done('只关掉了一部分开机启动');
        else {
          done('关掉开机启动');
          out.off.add(program.programKey);
        }
      } else if (kind === 'background') {
        const key = String(program.actions[0]?.payload.targetKey);
        const target = after.sealedTargets.find((t) => t.key === key);
        const extra = program.actions.filter((a) => a.kind === 'set_startup' && stillOn.has(String(a.payload.startupId)));
        out.failed.push(...extra.map((a) => a.id));
        // Entries the block was meant to switch off by itself have no action of their own, so look at them too.
        const left = after.startup.filter((s) => s.enabled && s.source !== 'service' && program.startKeys?.includes(keyOf(s)));
        // Blocking it again only counts if it actually stopped.
        const again = before.sealedTargets.some((t) => t.key === key && t.blocked);
        if (!target?.blocked || (again && !target.isClean)) {
          missed(again ? '还在运行' : '没有改成');
          out.failed.push(...program.actions.map((a) => a.id));
        } else {
          done(left.length > 0 ? '拦住了后台运行，开机启动没有全部关掉' : target.isClean ? '拦住后台运行' : '已经拦住，但现在还有进程在运行');
          // With a startup entry still on, only the block itself counts.
          for (const k of left.length > 0 ? [program.programKey] : startKeysOf(program)) out.off.add(k);
        }
      } else if (running.has(String(program.actions[0]?.payload.processName).toLowerCase())) {
        missed('还在运行');
        out.failed.push(...program.actions.map((a) => a.id));
      } else done('已经结束');
    }
  }
  return out;
}
