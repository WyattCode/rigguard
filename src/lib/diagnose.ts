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
  hasWindow: boolean;
  /** Lower-case program folder, shared between the startup and background views of one program. */
  programKey: string;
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

const trayNote = (tray: boolean | undefined) =>
  tray === false ? undefined : tray ? '有托盘图标，你可能在用，默认不勾选' : '分不清你是否在用，默认不勾选';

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
      note: back ? (t.hasWindow ? '你拦住过它，现在它开着窗口，默认不勾选' : '你拦住过它，现在又跑起来了') : trayNote(t.tray),
      optional: back ? t.hasWindow : t.tray !== false,
      actions: [back ? anomalyToAction(back) : blockToAction(t)]
    });
  }
  return found.sort((a, b) => b.memMb - a.memMb);
}

export function diagnose(report: SystemScanReport): Diagnosis {
  const hw = report.hardware;
  const programs = startPrograms(report.startup);
  const background = backgroundPrograms(report);
  const blockedKeys = new Set(background.map((b) => b.programKey));

  const startup: PlanProgram[] = [];
  for (const [key, items] of programs) {
    if (blockedKeys.has(key)) continue;
    // One protected, driver or must-keep entry vetoes the whole program.
    if (items.some((i) => i.locked || i.caution || shouldKeep(i.label, i.name, i.publisher, i.command))) continue;
    const first = items[0];
    startup.push({
      id: `boot:${key}`,
      name: first.label,
      memMb: Math.max(...items.map((i) => i.memMb)),
      running: items.some((i) => i.running),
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

  const groups: PlanGroup[] = (
    [
      { kind: 'runaway', programs: runaway },
      { kind: 'background', programs: background },
      { kind: 'startup', programs: startup }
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
  const sure = background.filter((b) => !b.optional);
  const suggestions = startup.length + sure.length;
  const gb = (mb: number) => `${(mb / 1024).toFixed(1)} GB`;

  let cause: Cause;
  let headline: string;
  let sub: string;
  if (disk) {
    cause = 'disk';
    headline = '硬盘出问题了，先备份重要文件';
    sub = disk.description;
  } else if (runaway.length > 0) {
    cause = 'runaway';
    headline = runaway.length === 1 ? `${runaway[0].name} 一直在占着电脑` : `有 ${runaway.length} 个程序占用一直偏高`;
    sub = '结束会丢掉没保存的内容，所以没有替你勾选。确认不用了，点「明细」勾上。';
  } else if (total > 0 && free / total < 0.15) {
    cause = 'memory';
    headline = '内存快用满了';
    sub = `${Math.round(hw.totalRamGb)} GB 内存只剩 ${gb(free)} 可用，切换程序会发卡。`;
  } else if (lowSpace) {
    cause = 'space';
    headline = `C 盘快满了，只剩 ${Math.round(hw.cFreeGb)} GB`;
    sub = '系统更新和软件缓存都要用 C 盘，太满会拖慢电脑。';
  } else if (suggestions >= 3 && startCount >= 3) {
    cause = 'startup';
    // Only claim they are a burden when the memory they hold says so.
    const heavy = [...startup, ...sure].reduce((a, p) => a + p.memMb, 0) >= 500;
    headline = `开机时有 ${startCount} 个程序${heavy ? '抢着启动' : '自动启动'}`;
    sub = heavy
      ? '这是现在最值得处理的一项。开机后它们大多不退出，一直占着内存。'
      : `其中 ${suggestions} 个不必开机就启动。内存现在还够用，关掉它们主要是让开机少等一些。`;
  } else if (sure.length > 0) {
    cause = 'background';
    headline = `有 ${sure.length} 个程序一直在后台运行`;
    sub = '你没有打开它们，它们也在占内存。';
  } else if (startup.length > 0) {
    cause = 'fewStartup';
    headline = `有 ${startup.length} 个程序不必开机就启动`;
    sub = '关掉之后，要用时照常打开就行。';
  } else if (background.length > 0) {
    cause = 'background';
    headline = `有 ${background.length} 个程序在后台运行，用不用由你定`;
    sub = '你可能正在用，所以没有替你勾选。用不着的，点「明细」勾上就能拦住。';
  } else {
    cause = 'none';
    headline = '没有发现拖慢电脑的东西';
    sub = '现在不需要做任何事。';
  }

  const advice: Advice[] = [];
  if (hw.uptimeHours >= 24 * 7) {
    advice.push({ id: 'restart', text: `已经 ${Math.floor(hw.uptimeHours / 24)} 天没有重启。重启一次能清掉越积越多的占用。`, button: '现在重启' });
  }
  if (hw.totalRamGb <= 8.5 && total > 0 && free / total < 0.35) {
    advice.push({ id: 'ram', text: `这台电脑只有 ${Math.round(hw.totalRamGb)} GB 内存，网页开得多还是会吃紧。加一条内存比任何软件都管用。` });
  }
  if (report.disks.some((d) => d.system && d.mediaType === 'HDD')) {
    advice.push({ id: 'ssd', text: 'Windows 装在机械硬盘上。换成固态硬盘，是这台电脑提速最明显的办法。' });
  }
  if (hw.powerSchemeGuid === POWER_SAVER) {
    advice.push({ id: 'power', text: '电脑现在是节能模式，性能被压低了。', button: '打开电源设置' });
  }
  if (hw.totalRamGb <= 8.5 && hw.animationsOn) {
    advice.push({ id: 'animations', text: '关掉 Windows 的动画效果，老电脑操作起来更跟手。', button: '打开动画设置' });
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
    alerts: report.alerts
  };
}

/** What the user has ticked or unticked by hand; anything not in here follows its default. */
export type Choices = Record<string, boolean>;

export const isTicked = (p: PlanProgram, choices: Choices) => choices[p.id] ?? !p.optional;

/** What the ticked programs add up to, for the "after" panel and the button. */
export function planOf(d: Diagnosis, choices: Choices, clean: boolean) {
  const chosen = d.groups.map((g) => ({ kind: g.kind, programs: g.programs.filter((p) => isTicked(p, choices)) })).filter((g) => g.programs.length > 0);
  const programs = chosen.flatMap((g) => g.programs.map((p) => ({ ...p, kind: g.kind })));
  const stopping = new Set(programs.filter((p) => p.kind !== 'runaway').map((p) => p.programKey));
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
