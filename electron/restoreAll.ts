import { dialog } from 'electron';
import { invalidSnapshots, listSnapshots, pendingRollbackJournals, rollbackMany } from './engine/executor';
import { turnedOff, type TurnedOff } from './engine/turnedOff';
import type { SnapshotRecord } from './engine/types';

const list = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join('、')} 等 ${names.length} 个` : names.join('、'));

const RESTORE_ABORTED = '无法确认恢复，卸载已中止';

async function showRestoreFailure(detail: string): Promise<void> {
  await dialog.showMessageBox({ type: 'error', title: 'iSweep', message: RESTORE_ABORTED, detail, buttons: ['确定'], noLink: true });
}

/**
 * Run by the uninstaller before anything is removed. Without iSweep there is no way left to switch
 * these back on, so the user is asked once. Nothing is shown when iSweep has nothing switched off.
 */
export async function restoreAllBeforeUninstall(): Promise<void> {
  let entries: TurnedOff[];
  let pending: string[];
  let snapshots: SnapshotRecord[];
  try {
    const invalid = invalidSnapshots();
    if (invalid.length > 0) throw new Error(`恢复记录损坏或无法读取：${list(invalid)}`);
    snapshots = listSnapshots();
    pending = pendingRollbackJournals();
    entries = turnedOff(snapshots, null).filter((e) => e.refs.length > 0);
  } catch (e) {
    await showRestoreFailure(e instanceof Error ? e.message : String(e));
    throw e;
  }

  const refs = entries.flatMap((e) => e.refs);
  for (const id of pending) {
    if (refs.some((ref) => ref.snapshotId === id)) continue;
    const record = snapshots.find((snapshot) => snapshot.id === id);
    refs.push({ snapshotId: id, actionIds: record?.items.map((item) => item.actionId) ?? [] });
  }
  if (refs.length === 0) return;
  const names = [...new Set([...entries.map((entry) => entry.name), ...pending.map((id) => `恢复日志 ${id}`)])];
  const ask = await dialog.showMessageBox({
    type: 'question',
    title: 'iSweep',
    message: `卸载前完成 ${refs.length} 个备份的恢复确认？`,
    detail: `${list(names)}${pending.length > 0 ? `\n\n有 ${pending.length} 个恢复日志尚未完成，必须处理后才能卸载。` : '\n\n如不恢复，这些项目将保持当前状态。重新安装 iSweep 后，仍可在“更改记录”中恢复。'}`,
    buttons: pending.length > 0 ? ['完成恢复', '中止卸载'] : ['恢复', '不恢复'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  });
  if (ask.response !== 0) {
    if (pending.length > 0) {
      const detail = '仍有恢复日志未确认，卸载已中止。';
      await showRestoreFailure(detail);
      throw new Error(detail);
    }
    return;
  }

  let left: string[];
  let pendingLeft: string[];
  let uacCancelled = false;
  let unsuccessful = '';
  try {
    const res = await rollbackMany(refs);
    uacCancelled = res.uacCancelled === true;
    unsuccessful = res.success ? '' : res.error || '恢复结果或偏好同步尚未确认。';
    left = turnedOff(listSnapshots(), null)
      .filter((e) => e.refs.length > 0)
      .map((e) => e.name);
    pendingLeft = pendingRollbackJournals();
    if (pendingLeft.length > 0 && !unsuccessful) unsuccessful = `仍有 ${pendingLeft.length} 个恢复日志未完成确认。`;
  } catch (e) {
    await showRestoreFailure(e instanceof Error ? e.message : String(e));
    throw e;
  }

  if (pendingLeft.length > 0 || (left.length === 0 && unsuccessful)) {
    const detail = `${unsuccessful || '恢复结果尚未确认。'}${left.length > 0 ? `\n仍需处理：${list(left)}` : ''}`;
    await showRestoreFailure(detail);
    throw new Error(detail);
  }

  if (left.length > 0) {
    const restored = Math.max(0, entries.length - left.length);
    const summary = restored > 0 ? `已恢复 ${restored} 个项目，仍有 ${left.length} 个项目需要处理。` : `仍有 ${left.length} 个项目需要处理。`;
    await showRestoreFailure(
      `${summary}\n${uacCancelled ? '未获得管理员授权：' : '仍需处理的项目：'}${list(left)}\n\n重新安装 iSweep 后，可在“更改记录”中恢复。`
    );
    throw new Error(`恢复未完成：${list(left)}`);
  }

  await dialog.showMessageBox({
    type: 'info',
    title: 'iSweep',
    message: `已完成 ${refs.length} 个备份的恢复确认。`,
    detail: '手动打开相应程序或重启电脑后生效。',
    buttons: ['确定'],
    noLink: true
  });
}
