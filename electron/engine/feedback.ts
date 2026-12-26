import type { SnapshotRecord } from './types';

/**
 * What a bug report needs, as text the user copies and sends themselves; iGuard uploads nothing.
 * Only the version, the Windows build and what the last change did. No paths, no account name, no logs.
 */
/** Some scheduled tasks carry the account's id in their name, and a name may be a path. */
const clean = (s: string) => s.replace(/[-_\\]?S-1-5-21-[\d-]+/gi, '').replace(/[a-z]:\\(?:[^\\]+\\)+/gi, '');

export function feedbackText(version: string, windowsBuild: string, snapshots: SnapshotRecord[]): string {
  const lines = [`iGuard ${version}`, `Windows ${windowsBuild}`];
  const last = snapshots[0];
  if (last) {
    const day = new Date(last.timestamp).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
    lines.push('', `最近一次处理（${day}${last.restored ? '，已全部撤销' : ''}）：`);
    for (const item of last.items.slice(0, 20)) {
      const state = item.failed ? '没有生效' : item.restored ? '已撤销' : '已生效';
      lines.push(`- ${clean(item.title)}：${state}`);
    }
    if (last.items.length > 20) lines.push(`- 另外 ${last.items.length - 20} 项`);
  } else {
    lines.push('', '还没有处理记录。');
  }
  lines.push('', '遇到的问题：', '');
  return lines.join('\n');
}

export const FEEDBACK_URL = 'https://github.com/WyattCode/rigguard/issues/new';
