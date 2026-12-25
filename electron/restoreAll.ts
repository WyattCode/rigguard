import { dialog } from 'electron';
import { listSnapshots, rollbackMany } from './engine/executor';
import { turnedOff } from './engine/turnedOff';

const list = (names: string[]) => (names.length > 8 ? `${names.slice(0, 8).join('、')} 等 ${names.length} 个` : names.join('、'));

/**
 * Run by the uninstaller before anything is removed. Without iGuard there is no way left to switch
 * these back on, so the user is asked once. Nothing is shown when iGuard has nothing switched off.
 */
export async function restoreAllBeforeUninstall(): Promise<void> {
  const entries = turnedOff(listSnapshots(), null);
  if (entries.length === 0) return;
  const names = entries.map((e) => e.name);

  const ask = await dialog.showMessageBox({
    type: 'question',
    title: 'iGuard',
    message: `iGuard 改过 ${entries.length} 个项目，卸载前要恢复原样吗？`,
    detail: `${list(names)}\n\n不恢复的话，它们在卸载后保持现在的样子。以后重新安装 iGuard，还能在“更改记录”里恢复。`,
    buttons: ['恢复', '不恢复'],
    defaultId: 0,
    cancelId: 1,
    noLink: true
  });
  if (ask.response !== 0) return;

  let message: string;
  let detail = '';
  try {
    const res = await rollbackMany(entries.flatMap((e) => e.refs));
    // Counted from the records afterwards: part of it can succeed while the rest is declined.
    const left = turnedOff(listSnapshots(), null).map((e) => e.name);
    const restored = entries.length - left.length;
    if (left.length === 0) {
      message = `已恢复 ${entries.length} 个项目。`;
      detail = '要用的程序，手动打开一次或重启电脑后生效。';
    } else {
      message = restored > 0 ? `已恢复 ${restored} 个，还有 ${left.length} 个没有恢复。` : `${left.length} 个项目没有恢复。`;
      detail = `${res.uacCancelled ? '没有通过管理员确认：' : '没有恢复成功：'}${list(left)}\n\n重新安装 iGuard 后，可以在“更改记录”里恢复。`;
    }
  } catch (e) {
    message = '恢复时出错，没有恢复。';
    detail = e instanceof Error ? e.message : String(e);
  }
  await dialog.showMessageBox({ type: 'info', title: 'iGuard', message, detail, buttons: ['知道了'], noLink: true });
}
