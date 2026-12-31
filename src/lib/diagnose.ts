/**
 * Turns a scan into the home page's verdict: one main cause, and the few things worth doing about it.
 * Pure functions, so the rules can be checked without the app.
 */
import type { ActionItem, AnomalyItem, BackgroundApp, SealedTargetStatus, StartupItem, SystemAlert, SystemScanReport } from '../../electron/engine/types';
import { processIdentity } from '../../electron/engine/processIdentity';
import { anomalyToAction, blockToAction, startupToAction } from './actions';
import { breaksSomething, ifItStops, madeBy } from './text';

/**
 * Things people expect to be running even though they never open them. Switching one off "works" and
 * then something quietly breaks (no sync, no remote access, no database), so they are never suggested.
 */
const KEEP_RE =
  /输入法|wetype|sogou|搜狗|pinyin|onedrive|dropbox|坚果云|nutstore|icloud|google ?drive|百度网盘|阿里云盘|syncthing|resilio|clash|v2ray|sing-box|shadowsocks|vpn|tailscale|zerotier|wireguard|forticlient|dingtalk|钉钉|企业微信|wxwork|feishu|飞书|\blark\b|teams|todesk|sunlogin|向日葵|teamviewer|anydesk|rustdesk|parsec|gameviewer|uu远程|vnc|1password|bitwarden|keepass|lastpass|snipaste|pixpin|ditto|powertoys|everything|translucenttb|utools|quicker|autohotkey|listary|docker|postgres|mysql|mariadb|mongo|redis|sql ?server|vmware|virtualbox|nginx|apache|tomcat|ollama/i;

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
  note?: string;
  /** What the program is, when iSweep knows it. */
  about?: string;
  /** Listed but not ticked: the user may be using it, so choosing it is up to them. */
  optional?: boolean;
  /** It also sets off an alert for heavy use. */
  heavy?: boolean;
  actions: ActionItem[];
}

export interface PlanGroup {
  kind: PlanKind;
  programs: PlanProgram[];
}

export type Cause = 'disk' | 'runaway' | 'memory' | 'startup' | 'background' | 'fewStartup' | 'none';

export interface Advice {
  id: 'space' | 'ram' | 'ssd' | 'power' | 'animations';
  text: string;
  button?: string;
}

export interface Diagnosis {
  cause: Cause;
  headline: string;
  sub: string;
  groups: PlanGroup[];
  /** Distinct programs that start by themselves at sign-in. */
  startCount: number;
  startKeys: string[];
  advice: Advice[];
  alerts: SystemAlert[];
  /** Busy programs left out because the user asked not to hear about them. */
  hiddenRunaway: number;
}

const POWER_SAVER = 'a1841308-3541-4fab-bc81-f71556f20b4a';
export const keyOf = (s: StartupItem) => s.programKey || s.id.toLowerCase();

/** The entry that names a program: its own start entry rather than one of its tasks or services. */
export const leadOf = (items: StartupItem[]) => items.find((i) => i.source !== 'task' && i.source !== 'service') ?? items[0];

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
  /** A window is open: it is in use, and starting it by hand holds the same memory. */
  open?: boolean;
  about?: string;
}

/** Programs that start by themselves at sign-in, biggest first: what the startup bars are drawn from. */
export function bootPrograms(report: SystemScanReport): BootProgram[] {
  return [...startPrograms(report.startup)]
    .map(([key, items]) => ({ key, name: leadOf(items).label, mb: Math.max(...items.map((i) => i.memMb)), open: items.some((i) => i.hasWindow), about: items.find((i) => i.about)?.about }))
    .sort((a, b) => b.mb - a.mb || a.name.localeCompare(b.name, 'zh-CN'));
}

const trayNote = (tray: boolean | undefined) =>
  tray === false ? undefined : tray ? '有托盘图标，可能正在使用' : '无法确定是否正在使用';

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
      note: breaksSomething(a.about) ? ifItStops(a.about!, '禁用后') : trayNote(a.tray) || (a.publisher ? madeBy(a.publisher) : a.folder),
      about: a.about,
      optional: a.tray !== false || breaksSomething(a.about),
      actions: [blockToAction(a)]
    }));
  for (const t of report.sealedTargets) {
    if (t.isClean) continue;
    const active = t.runningCount > 0 || t.activeServices.length > 0;
    // Something the user already blocked that is running again is always offered.
    const back = report.anomalies.find((an) => an.reason === 'resurrected' && an.targetKey === t.key);
    if (!back && (t.blocked || t.hasWindow || shouldKeep(t.label, ...t.processNames, ...t.serviceNames))) continue;
    // A service that is only stopped, not disabled, belongs on the services page, not in the plan.
    if (!t.blocked && !active) continue;
    const serviceNames = [...new Set([...t.activeServices, ...(t.notDisabledServices ?? [])])];
    const serviceNote = serviceNames.length > 0 && t.runningCount === 0 ? `服务未禁用：${serviceNames.join('、')}` : undefined;
    found.push({
      id: t.key,
      name: t.label,
      memMb: t.memMb,
      running: active,
      hasWindow: t.hasWindow,
      programKey: `builtin:${t.key}`,
      note: back ? (t.hasWindow ? '已禁用，当前有打开的窗口' : '已禁用，但再次运行') : serviceNote ?? (breaksSomething(t.brief) ? t.brief : trayNote(t.tray)),
      optional: back ? t.hasWindow : !active || t.tray !== false || breaksSomething(t.brief),
      actions: [back ? anomalyToAction(back) : blockToAction(t)]
    });
  }
  return found.sort((a, b) => b.memMb - a.memMb);
}

/**
 * The blockable program a process belongs to, if iSweep can keep it from starting by itself. Chat, sync,
 * remote access and driver software is left out: being busy is no reason to switch those off for good.
 */
export function ownerOf(processName: string, report: SystemScanReport, processPath?: string): BackgroundApp | SealedTargetStatus | undefined {
  const path = processPath?.toLowerCase();
  const mine = (t: { processNames: string[]; folder?: string }) => {
    if (!t.processNames.some((n) => n.toLowerCase() === processName.toLowerCase())) return false;
    if (!path || !t.folder) return true;
    const folder = t.folder.toLowerCase();
    return path === folder || path.startsWith(`${folder}\\`);
  };
  return (
    report.sealedTargets.find((t) => !t.blocked && mine(t) && !shouldKeep(t.label, ...t.processNames, ...t.serviceNames)) ??
    report.apps.find((a) => mine(a) && !a.caution && !shouldKeep(a.label, a.publisher, a.folder, ...a.processNames, ...a.serviceNames))
  );
}

/** What the user told earlier checks. Keys are programKeys, which stay the same from scan to scan. */
export interface Prefs {
  /** Unticked or switched back on before: listed, never ticked in advance. */
  kept: ReadonlySet<string>;
  /** "Don't suggest this again": not listed at all. */
  ignored: ReadonlySet<string>;
}

export const NO_PREFS: Prefs = { kept: new Set(), ignored: new Set() };

/** Programs the user wants left as they are, for whichever reason. */
export const wantedOn = (prefs: Prefs): ReadonlySet<string> => new Set([...prefs.kept, ...prefs.ignored]);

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

/** Everything the user said not to suggest again, under each key it is known by, so no page offers it as something to switch off. */
export function leftAlone(report: SystemScanReport, prefs: Prefs): ReadonlySet<string> {
  const aliases = aliasesOf(report);
  return new Set([...prefs.ignored].flatMap((k) => [k, ...(aliases.get(k) ?? [])]));
}

/** What to take back so that the program under this key is suggested again: it may be on the list under another of its keys. */
export function ignoredKeys(report: SystemScanReport, prefs: Prefs, key: string): string[] {
  const aliases = aliasesOf(report);
  return [...prefs.ignored].filter((k) => k === key || aliases.get(k)?.has(key));
}

/** Every key a program is known by, so clearing a preference removes all of its aliases. */
export function keysOfProgram(report: SystemScanReport, key: string): string[] {
  const aliases = aliasesOf(report);
  return [key, ...(aliases.get(key) ?? [])];
}

const honour = (list: PlanProgram[], prefs: Prefs, aliases: Map<string, Set<string>>): PlanProgram[] =>
  list
    .map((p) => ({ ...p, keys: [p.programKey, ...(aliases.get(p.programKey) ?? [])] }))
    .filter((p) => !p.keys.some((k) => prefs.ignored.has(k)))
    .map((p) => (p.keys.some((k) => prefs.kept.has(k)) ? { ...p, optional: true, note: '此前已选择保留' } : p));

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
    const first = leadOf(items);
    const about = items.find((i) => i.about)?.about;
    startup.push({
      id: `boot:${key}`,
      name: first.label,
      memMb: Math.max(...items.map((i) => i.memMb)),
      running: items.some((i) => i.running),
      runningUnknown: items.some((i) => i.runningUnknown),
      hasWindow: items.some((i) => i.hasWindow),
      programKey: key,
      note: breaksSomething(about) ? ifItStops(about!, '关闭自启后') : first.publisher ? madeBy(first.publisher) : undefined,
      about,
      optional: breaksSomething(about),
      actions: items.map(startupToAction)
    });
  }
  startup.sort((a, b) => b.memMb - a.memMb || a.name.localeCompare(b.name, 'zh-CN'));

  // Ending a process cannot be undone and loses unsaved work, so these are never ticked in advance.
  // Windows' own processes are not offered at all.
  // One that can be blocked is offered that instead: ending it alone does not keep it from coming back.
  const rowFor = (a: AnomalyItem) => {
    const matches = report.processes.filter((p) =>
      p.name.toLowerCase() === a.processName.toLowerCase() &&
      (!a.processPath || (p.path || p.iconPath || '').toLowerCase() === a.processPath.toLowerCase())
    );
    return !a.processPath && matches.length > 1 ? undefined : matches[0];
  };
  const ambiguous = (a: AnomalyItem) => !a.processPath && report.processes.filter((p) => p.name.toLowerCase() === a.processName.toLowerCase()).length > 1;
  const blockable = (a: AnomalyItem) => {
    const owner = ownerOf(a.processName, report, a.processPath);
    const row = owner && background.find((b) => b.id === owner.key);
    // "Don't suggest this again" said about the alert still holds.
    if (!row || prefs.ignored.has(`proc:${processIdentity(a.processName, a.processPath)}`)) return false;
    row.heavy = true;
    row.note = a.metricText;
    return true;
  };
  const runaway: PlanProgram[] = report.anomalies
    .filter((a) => a.reason !== 'resurrected' && !ambiguous(a) && !rowFor(a)?.isSystem && !blockable(a))
    .map((a) => {
      const row = rowFor(a);
      return {
        id: a.id,
        name: `${row?.label || a.processName}${a.processPath ? ` · ${a.processPath}` : ''}`,
        memMb: row?.memMb ?? 0,
        running: true,
        hasWindow: false,
        programKey: `proc:${processIdentity(a.processName, a.processPath)}`,
        note: a.metricText,
        about: row?.about,
        optional: true,
        actions: [anomalyToAction(a)]
      };
    });

  // The groups below still count every program: ignoring one does not make it lighter.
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

  const total = hw.totalRamGb * 1024;
  const free = hw.freeRamGb * 1024;
  const startCount = programs.size;
  const disk = report.alerts.find((a) => a.id.startsWith('disk_'));
  const lowSpace = report.alerts.some((a) => a.id === 'low_space');
  // The verdict speaks only for what is ticked; optional programs are the user's call.
  const sure = shownBackground.filter((b) => !b.optional);
  const sureStartup = shownStartup.filter((b) => !b.optional);
  const suggestions = sureStartup.length + sure.length;
  const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;

  const heavy = [...shownRunaway, ...shownBackground.filter((b) => b.heavy)];

  let cause: Cause;
  let headline: string;
  let sub: string;
  if (disk) {
    cause = 'disk';
    headline = '硬盘状态异常，请先备份重要文件';
    sub = disk.description;
  } else if (heavy.length > 0) {
    cause = 'runaway';
    headline = heavy.length === 1 ? `${heavy[0].name} 占用过高` : `${heavy.length} 个程序占用过高`;
    sub = shownRunaway.length > 0 ? '默认未勾选，结束会丢失未保存的内容。' : '可禁止其后台运行，不卸载软件。默认未勾选。';
  } else if (total > 0 && free / total < 0.15) {
    cause = 'memory';
    headline = '可用内存不足';
    sub = `共 ${Math.round(hw.totalRamGb)} GB 内存，剩余 ${gb(free)}。`;
  } else if (suggestions >= 3 && startCount >= 3) {
    cause = 'startup';
    // Only claim they are a burden when the memory they hold says so.
    const held = [...sureStartup, ...sure].reduce((a, p) => a + p.memMb, 0);
    headline = sure.length > 0 ? `发现 ${suggestions} 个可优化的程序` : `${suggestions} 个程序可关闭开机启动`;
    sub = held >= 500 ? `当前共占用 ${held >= 999.5 ? gb(held) : `${Math.round(held)} MB`} 内存。` : `当前共有 ${startCount} 个程序开机启动。`;
  } else if (sure.length > 0) {
    cause = 'background';
    headline = `${sure.length} 个程序持续在后台运行`;
    sub = '未打开窗口，持续占用内存。';
  } else if (sureStartup.length > 0) {
    cause = 'fewStartup';
    headline = `${sureStartup.length} 个程序可关闭开机启动`;
    sub = '不卸载软件，需要时可手动打开。';
  } else if (shownBackground.length > 0) {
    cause = 'background';
    headline = `${shownBackground.length} 个程序可禁止后台运行`;
    sub = '默认未勾选，请按需选择。';
  } else if (shownStartup.length > 0) {
    cause = 'fewStartup';
    headline = `${shownStartup.length} 个程序可关闭开机启动`;
    sub = '默认未勾选，请按需选择。';
  } else {
    cause = 'none';
    // Saying nothing was found would be untrue while some are being left out on request.
    headline = hidden > 0 ? '没有需要处理的程序' : '未发现影响性能的程序';
    sub = hidden > 0 ? `不包括已设为“不再建议”的 ${hidden} 个程序。` : '';
  }

  const advice: Advice[] = [];
  // The home page is about speed; a nearly full drive gets one line that leads to the cleaning page.
  if (lowSpace) advice.push({ id: 'space', text: '系统盘可用空间不足，会影响系统更新和运行速度。', button: '前往清理' });
  if (hw.totalRamGb <= 8.5 && total > 0 && free / total < 0.35) {
    advice.push({ id: 'ram', text: `内存容量为 ${Math.round(hw.totalRamGb)} GB，同时打开较多网页时可能不足，建议增加内存。` });
  }
  if (report.disks.some((d) => d.system && d.mediaType === 'HDD')) {
    advice.push({ id: 'ssd', text: 'Windows 安装在机械硬盘上，更换为固态硬盘可明显提升速度。' });
  }
  if (hw.powerSchemeGuid === POWER_SAVER) {
    advice.push({ id: 'power', text: '当前电源计划为节能。', button: '打开电源设置' });
  }
  if (hw.totalRamGb <= 8.5 && hw.animationsOn) {
    advice.push({ id: 'animations', text: '关闭 Windows 动画效果可提升低配置电脑的响应速度。', button: '打开动画设置' });
  }

  return {
    cause,
    headline,
    sub,
    groups,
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
export function planOf(d: Diagnosis, choices: Choices) {
  const chosen = d.groups.map((g) => ({ kind: g.kind, programs: g.programs.filter((p) => isTicked(p, choices)) })).filter((g) => g.programs.length > 0);
  const programs = chosen.flatMap((g) => g.programs.map((p) => ({ ...p, kind: g.kind })));
  const stopping = new Set(programs.filter((p) => p.kind !== 'runaway').flatMap(startKeysOf));
  const actions = [...new Map(programs.flatMap((p) => p.actions).map((a) => [a.id, a])).values()];
  return {
    groups: chosen,
    actions,
    /** Freed as soon as the programs are stopped. */
    freedNowMb: programs.filter((p) => p.kind !== 'startup').reduce((a, p) => a + p.memMb, 0),
    startAfter: d.startCount - d.startKeys.filter((k) => stopping.has(k)).length,
    /** Ticked programs; one listed in two groups counts once. */
    count: new Set(programs.map((p) => p.programKey)).size
  };
}

export interface Outcome {
  done: { program: PlanProgram; kind: PlanKind; what: string }[];
  missed: { program: PlanProgram; why: string }[];
  /** Keys of the programs that will no longer start or run by themselves. */
  off: Set<string>;
  /** Startup entry ids actually switched off, for per-entry memory accounting. */
  offStartupIds: Set<string>;
  /** Ids of the actions that did not take. */
  failed: string[];
}

/**
 * What a finished run really changed, read from the computer. A program dropping off the list
 * of suggestions proves nothing: it may only have gone quiet for the moment.
 */
export function outcomeOf(groups: PlanGroup[], before: SystemScanReport, after: SystemScanReport): Outcome {
  // An incomplete inventory cannot prove a startup change took: with no entries read, every entry
  // would look switched off. Startup and background outcomes are unknown then, never done.
  const startupKnown = after.startupRead !== false;
  const stillOn = new Set(after.startup.filter((s) => s.enabled).map((s) => s.id));
  const running = (action: ActionItem | undefined) => {
    if (!action || action.kind !== 'kill_process') return false;
    const name = String(action.payload.processName || '').toLowerCase();
    const path = String(action.payload.processPath || '').toLowerCase();
    return after.processes.some((p) => p.name.toLowerCase() === name && (!path || (p.path || p.iconPath || '').toLowerCase() === path));
  };
  const out: Outcome = { done: [], missed: [], off: new Set(), offStartupIds: new Set(), failed: [] };

  for (const { kind, programs } of groups) {
    for (const program of programs) {
      const done = (what: string) => out.done.push({ program, kind, what });
      const missed = (why: string) => out.missed.push({ program, why });
      if ((kind === 'startup' || kind === 'background') && !startupKnown) {
        missed('复查时无法读取开机启动项，无法确认。');
        out.failed.push(...program.actions.map((a) => a.id));
        continue;
      }
      if (kind === 'startup') {
        const left = program.actions.filter((a) => stillOn.has(String(a.payload.startupId)));
        out.failed.push(...left.map((a) => a.id));
        const count = program.actions.length - left.length;
        if (count === 0) missed('关闭后复查，开机启动仍处于开启状态。请在该软件的设置中关闭。');
        else if (count < program.actions.length) done('部分开机启动已关闭');
        else {
          done('已关闭开机启动');
          out.off.add(program.programKey);
          for (const a of program.actions) out.offStartupIds.add(String(a.payload.startupId));
        }
      } else if (kind === 'background') {
        const key = String(program.actions[0]?.payload.targetKey);
        const target = after.sealedTargets.find((t) => t.key === key);
        const extra = program.actions.filter((a) => a.kind === 'set_startup' && stillOn.has(String(a.payload.startupId)));
        // Entries the block was meant to switch off by itself have no action of their own, so look at them too.
        const covered = new Set(target?.startupEntries?.filter((e) => e.covered).map((e) => e.id) ?? []);
        const coveredLeft = [...covered].filter((id) => stillOn.has(id)).length;
        const left = after.startup.filter(
          (s) => s.enabled && s.source !== 'service' && program.startKeys?.includes(keyOf(s)) && !covered.has(s.id)
        );
        const leftCount = left.length + coveredLeft;
        // Blocking it again only counts if it actually stopped.
        const again = before.sealedTargets.some((t) => t.key === key && t.blocked);
        const runningLeft = Boolean(target && (target.runningCount > 0 || target.activeServices.length > 0 || (target.notDisabledServices?.length ?? 0) > 0 || target.hasWindow));
        // Only entries enabled before this run and disabled afterwards count as switched off.
        // Already-disabled or uncovered entries must not trigger a restart hint.
        const actionStartupIds = new Set(
          program.actions.filter((a) => a.kind === 'set_startup' && a.payload.enable !== true).map((a) => String(a.payload.startupId))
        );
        const closedStartupIds = before.startupRead !== false
          ? before.startup.filter((s) => {
              if (!s.enabled || (!covered.has(s.id) && !actionStartupIds.has(s.id))) return false;
              return after.startup.find((a) => a.id === s.id)?.enabled === false;
            }).map((s) => s.id)
          : [];
        for (const id of closedStartupIds) out.offStartupIds.add(id);
        const sealDone = Boolean(target?.blocked) && !(again && runningLeft);
        if (!target?.blocked || (again && runningLeft)) {
          missed(again ? '仍在运行' : '禁用失败');
          // A re-disable can fail to stop the program while its covered startup entries really did close.
          const failedActions = closedStartupIds.length > 0
            ? program.actions.filter((a) => a.kind !== 'set_startup' || stillOn.has(String(a.payload.startupId)))
            : program.actions;
          out.failed.push(...failedActions.map((a) => a.id));
          if (closedStartupIds.length > 0) done(leftCount > 0 ? '部分开机启动已关闭' : '已关闭开机启动');
        } else {
          out.failed.push(...extra.map((a) => a.id));
          const serviceLeft = target.activeServices.length > 0 || (target.notDisabledServices?.length ?? 0) > 0;
          done(
            leftCount > 0
              ? '已禁止后台运行，部分开机启动未关闭'
              : target.isClean
                ? '已禁止后台运行'
                : serviceLeft
                  ? '已禁止后台运行，服务未禁用'
                  : '已禁止后台运行，但仍有进程或服务未关闭'
          );
        }
        if (leftCount === 0 && closedStartupIds.length > 0) {
          const closedKeys = before.startup.filter((s) => closedStartupIds.includes(s.id)).map(keyOf);
          for (const k of sealDone ? startKeysOf(program) : closedKeys) out.off.add(k);
        }
      } else if (running(program.actions[0])) {
        missed('仍在运行');
        out.failed.push(...program.actions.map((a) => a.id));
      } else done('已结束');
    }
  }
  return out;
}
