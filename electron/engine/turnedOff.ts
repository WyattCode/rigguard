/**
 * Everything iGuard switched off and has not switched back on, one entry per program. This is what
 * answers "something stopped working since": no need to know which day or which change it was.
 * Pure functions, so the rules can be checked without the app.
 */
import type { SnapshotRecord, StartupItem, SystemScanReport } from './types';

export interface TurnedOff {
  name: string;
  iconPath?: string;
  /** What was done to it, in plain words. */
  whats: string[];
  /** When it was last switched off. */
  when: string;
  /** What to undo, newest change first. */
  refs: { snapshotId: string; actionIds: string[] }[];
}

const afterColon = (title: string) => title.slice(title.indexOf('：') + 1);

type Item = SnapshotRecord['items'][number];

/** The program a change was about, as it was called then. */
function subject(item: Item): string {
  const prev = (item.prevState as { item?: StartupItem } | undefined)?.item;
  // "结束异常进程：name (figures)" carries what it measured at the time.
  const name = prev?.label || afterColon(item.title);
  return item.title.startsWith('结束异常进程') ? name.replace(/ \([^()]*\)$/, '') : name;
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
    off && `关掉了${off}的开机启动`,
    back && `打开了${back}的开机启动`,
    blocked && `拦住了${blocked}`.trimEnd(),
    ended && `结束了${ended}`.trimEnd(),
    tuned && `调整了 ${tuned} 项系统设置`,
    of('clean_cache').length > 0 && '清理了临时文件'
  ]
    .filter(Boolean)
    .join('，');
}

export function turnedOff(snapshots: SnapshotRecord[], report: SystemScanReport | null): TurnedOff[] {
  const found = new Map<string, TurnedOff>();
  const newestFirst = [...snapshots].sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  for (const snap of newestFirst) {
    if (snap.restored) continue;
    for (const item of snap.items) {
      if (!item.reversible || item.restored) continue;
      let name: string;
      let what: string;
      let iconPath: string | undefined;
      if (item.kind === 'set_startup') {
        const prev = (item.prevState as { item?: StartupItem } | undefined)?.item;
        // Only entries iGuard turned off; turning one on is not something to "recover" from.
        // One that did not take is still on, so there is nothing to recover either.
        if (!prev?.enabled || item.failed) continue;
        // Switched back on elsewhere, for example in Task Manager.
        if (report?.startup.some((s) => s.id === prev.id && s.enabled)) continue;
        name = prev.label;
        what = prev.source === 'service' ? '系统服务改成了手动启动' : '开机启动已关闭';
        iconPath = prev.iconPath;
      } else if (item.kind === 'seal_target') {
        // Listed even when not marked as blocked: a change that failed half way still needs undoing.
        const status = report?.sealedTargets.find((t) => t.key === String(item.payload.targetKey || ''));
        name = afterColon(item.title);
        what = '已禁止在后台运行';
        iconPath = status?.iconPath;
      } else if (item.kind === 'set_tuning') {
        name = item.title;
        what = '系统设置改过';
      } else continue;

      let entry = found.get(name);
      if (!entry) {
        entry = { name, iconPath, whats: [], when: snap.timestamp, refs: [] };
        found.set(name, entry);
      }
      entry.iconPath ||= iconPath;
      if (!entry.whats.includes(what)) entry.whats.push(what);
      const ref = entry.refs.find((r) => r.snapshotId === snap.id);
      if (ref) ref.actionIds.push(item.actionId);
      else entry.refs.push({ snapshotId: snap.id, actionIds: [item.actionId] });
    }
  }
  return [...found.values()];
}
