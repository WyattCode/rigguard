import type { SnapshotRecord } from './types';

/**
 * What a bug report needs, as text the user copies and sends themselves; iSweep uploads nothing.
 * Only the version, the Windows build and what the last change did. No paths, no account name, no logs.
 */
/** Some scheduled tasks carry the account's id in their name, and a name may be a path. */
const clean = (s: string) =>
  s
    .replace(/[-_\\]?S-1-5-21-[\d-]+/gi, '')
    // Drop drive and UNC paths whole, including directory-only paths and names containing spaces.
    // The match runs to the end of the line on purpose: a path component may contain spaces, and
    // leaving any of it behind could leak the account name. Losing some trailing words is safer.
    .replace(/[a-z]:\\(?:[^\\\r\n]+\\)*[^\\\r\n]*|\\\\(?:[^\\\r\n]+\\)*[^\\\r\n]*/gi, '');

export function feedbackText(version: string, windowsBuild: string, snapshots: SnapshotRecord[]): string {
  const lines = [`iSweep ${version}`, `Windows ${windowsBuild}`];
  const last = snapshots[0];
  if (last) {
    const day = new Date(last.timestamp).toLocaleDateString('zh-CN', { year: 'numeric', month: 'long', day: 'numeric' });
    lines.push('', `最近一次处理（${day}${last.restored ? '，已全部撤销' : ''}）：`);
    for (const item of last.items.slice(0, 20)) {
      const state = item.restored
        ? '已撤销'
        : item.rollbackStatus === 'pending' || item.rollbackStatus === 'unknown'
          ? '恢复结果不确定'
          : item.rollbackStatus === 'failed'
            ? '恢复失败'
            : item.rollbackStatus === 'not_attempted'
              ? '未恢复'
              : item.execution === 'unknown'
                ? '结果不确定'
                : item.failed || item.execution === 'failed'
                  ? '未生效'
                  : '已生效';
      lines.push(`- ${clean(item.title)}：${state}`);
    }
    if (last.items.length > 20) lines.push(`- 其他 ${last.items.length - 20} 项`);
  } else {
    lines.push('', '暂无处理记录。');
  }
  lines.push('', '问题描述：', '');
  return lines.join('\n');
}

export const FEEDBACK_URL = 'https://github.com/WyattCode/rigguard/issues/new';
