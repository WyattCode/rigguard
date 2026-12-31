/**
 * Everything iSweep switched off and has not switched back on, one entry per program. This is what
 * answers "something stopped working since": no need to know which day or which change it was.
 * Programs in `leave` are ones the user said to keep: finding those on again is no news.
 * Pure functions, so the rules can be checked without the app.
 */
import { productName } from './about';
import type { SnapshotRecord, StartupItem, SystemScanReport } from './types';

export interface TurnedOff {
  name: string;
  /** What was done to it, in plain words. */
  whats: string[];
  /** When it was last switched off. */
  when: string;
  /** What to undo, newest change first. */
  refs: { snapshotId: string; actionIds: string[] }[];
  /** Switched off here, yet starting by itself again although nobody undid it in iSweep. */
  backOn?: StartupItem;
  /** A later restore attempt may already have happened; retry requires fresh evidence. */
  uncertain?: boolean;
}

const afterColon = (title: string) => title.slice(title.indexOf('：') + 1);

/** Records keep the words of the version that wrote them; one setting must not be listed twice for that. */
const inTodaysWords = (title: string) =>
  title.replace(/^关掉 /, '关闭 ').replace(/^切回 Windows 平衡电源方案$/, '切换到 Windows 平衡电源计划').replace('已卸载软件留下的服务', '已卸载软件的残留服务');

type Item = SnapshotRecord['items'][number];

const before = (item: Item) => (item.prevState as { item?: StartupItem } | undefined)?.item;

/** The name a change was filed under. */
function filedAs(item: Item): string {
  // "结束异常进程：name (figures)" carries what it measured at the time.
  const label = before(item)?.label;
  const name = typeof label === 'string' && label ? label : afterColon(item.title);
  return item.title.startsWith('结束异常进程') ? name.replace(/ \([^()]*\)$/, '') : name;
}

/** The program a change was about. Older records may hold a file name people would not recognise. */
function subject(item: Item): string {
  const name = filedAs(item);
  const known = item.kind === 'set_startup' || item.kind === 'kill_process';
  const prevName = before(item)?.name;
  const processName = item.payload?.processName;
  return (
    (known &&
      productName([
        name,
        typeof prevName === 'string' ? prevName : undefined,
        typeof processName === 'string' ? processName : undefined
      ])) ||
    name
  );
}

export const titleOf = (item: Item) => {
  const was = filedAs(item);
  if (!was) return inTodaysWords(item.title);
  // Replace only the name after the colon: a program called "开机启动" must not rewrite the action.
  const colon = item.title.indexOf('：');
  if (colon < 0) return inTodaysWords(item.title.replace(was, () => subject(item)));
  const head = item.title.slice(0, colon + 1);
  const tail = item.title.slice(colon + 1);
  const nextTail = tail.startsWith(was) ? `${subject(item)}${tail.slice(was.length)}` : tail.replace(was, () => subject(item));
  return inTodaysWords(`${head}${nextTail}`);
};

/** The entry this change switched off, if it is on again now. */
export function onAgain(item: Item, report: SystemScanReport | null): StartupItem | undefined {
  const failed = item.failed === true || item.execution === 'failed';
  const unknown = item.failed !== true && item.execution === 'unknown';
  const prev = item.kind === 'set_startup' && (!failed || unknown) && !item.restored ? before(item) : undefined;
  return prev?.enabled ? report?.startup.find((s) => s.id === prev.id && s.enabled) : undefined;
}

/** Up to two names, then a count: "A、B 等 5 个程序". Latin letters get a space between them and Chinese. */
function named(items: Item[]): string {
  const names = [...new Set(items.map(subject))];
  if (names.length === 0) return '';
  const latin = (c: string) => /[\x21-\x7e]/.test(c);
  const text = names.length > 2 ? `${names.slice(0, 2).join('、')} 等 ${names.length} 个程序` : names.join('、');
  return `${latin(text[0]) ? ' ' : ''}${text}${latin(text[text.length - 1]) ? ' ' : ''}`;
}

/** What a set of changes amounts to, in one short line. */
export function describeItems(items: SnapshotRecord['items']): string {
  const of = (kind: string, only: (i: Item) => boolean = () => true) => items.filter((i) => i.kind === kind && only(i));
  const on = (i: Item) => i.payload.enable === true;
  const off = named(of('set_startup', (i) => !on(i)));
  const back = named(of('set_startup', on));
  const blocked = named(of('seal_target'));
  const ended = named(of('kill_process'));
  const tuned = of('set_tuning').length;
  return [
    off && `关闭了${off}的开机启动`,
    back && `开启了${back}的开机启动`,
    blocked && `禁止了${blocked}后台运行`,
    ended && `结束了${ended}`.trimEnd(),
    tuned && `调整了 ${tuned} 项系统设置`,
    of('clean_cache').length > 0 && '清理了临时文件'
  ]
    .filter(Boolean)
    .join('，');
}

export function turnedOff(snapshots: SnapshotRecord[], report: SystemScanReport | null, leave: ReadonlySet<string> = new Set()): TurnedOff[] {
  const found = new Map<string, TurnedOff>();
  /** Startup entries whose newest change has been looked at: only that one says what the user wanted last. */
  const decided = new Set<string>();
  const newestFirst = [...snapshots].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  for (const snap of newestFirst) {
    for (const item of snap.items) {
      if (item.rollbackStatus === 'confirmed') continue;
      const failed = item.failed === true || item.execution === 'failed';
      const unknown = item.failed !== true && item.execution === 'unknown';
      const rollbackUncertain = item.rollbackStatus === 'pending' || item.rollbackStatus === 'unknown';
      const id = item.kind === 'set_startup' && (!failed || unknown || rollbackUncertain) && !item.restored && !snap.restored ? before(item)?.id : undefined;
      const newest = id !== undefined && !decided.has(id);
      if (id !== undefined) {
        // A later enable or disable supersedes every older ref for this entry, even with no live report.
        if (!newest) continue;
        decided.add(id);
      }
      if (!item.reversible || item.restored || snap.restored) continue;
      let name: string;
      let what: string;
      if (item.kind === 'set_startup') {
        const prev = (item.prevState as { item?: StartupItem } | undefined)?.item;
        // Only entries iSweep turned off; turning one on is not something to "recover" from.
        // Proven failures are still on; unknown outcomes remain eligible because they may be partial.
        if (!prev?.enabled || (failed && !unknown && !rollbackUncertain)) continue;
        // Switched back on elsewhere, for example in Task Manager.
        const on = onAgain(item, report);
        if (on && !rollbackUncertain) {
          const wanted = leave.has(on.programKey || on.id.toLowerCase());
          if (newest && !on.locked && !wanted) found.set(`on:${on.id}`, { name: subject(item), whats: ['开机启动已重新开启'], when: snap.timestamp, refs: [], backOn: on });
          continue;
        }
        name = subject(item);
        what = prev.source === 'service' ? '系统服务已改为手动启动' : '开机启动已关闭';
      } else if (item.kind === 'seal_target') {
        // Listed even when not marked as blocked: a change that failed half way still needs undoing.
        name = inTodaysWords(afterColon(item.title));
        what = '已禁止后台运行';
      } else if (item.kind === 'set_tuning') {
        name = inTodaysWords(item.title);
        what = '系统设置已更改';
      } else continue;

      let entry = found.get(name);
      if (!entry) {
        entry = { name, whats: [], when: snap.timestamp, refs: [], ...(rollbackUncertain ? { uncertain: true } : {}) };
        found.set(name, entry);
      } else if (rollbackUncertain) entry.uncertain = true;
      if (!entry.whats.includes(what)) entry.whats.push(what);
      const ref = entry.refs.find((r) => r.snapshotId === snap.id);
      if (ref) ref.actionIds.push(item.actionId);
      else entry.refs.push({ snapshotId: snap.id, actionIds: [item.actionId] });
    }
  }
  return [...found.values()];
}
