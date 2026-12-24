/**
 * Everything iGuard switched off and has not switched back on, one entry per program. This is what
 * answers "something stopped working since": no need to know which day or which change it was.
 * Pure functions, so the rules can be checked without the app.
 */
import type { SnapshotRecord, StartupItem, SystemScanReport } from '../../electron/engine/types';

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

/** What a set of changes amounts to, in one short line. */
export function describeItems(items: SnapshotRecord['items']): string {
  const count = (kind: string) => items.filter((i) => i.kind === kind).length;
  return [
    count('set_startup') && `改了 ${count('set_startup')} 个开机启动项`,
    count('seal_target') && `拦住了 ${count('seal_target')} 个后台程序`,
    count('clean_cache') && '清理了临时文件',
    count('set_tuning') && `调整了 ${count('set_tuning')} 项系统设置`,
    count('kill_process') && `结束了 ${count('kill_process')} 个程序`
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
