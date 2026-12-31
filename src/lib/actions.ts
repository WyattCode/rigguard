import type { ActionItem, AnomalyItem, BackgroundApp, ProcessRow, SealedTargetStatus, StartupItem, StartupSource } from '../../electron/engine/types';
import { killActionId } from '../../electron/engine/processIdentity';

/**
 * Turns a live anomaly into the queueable action the executor understands.
 * Shared by the overview and the process page so both build identical ids/payloads.
 */
export function anomalyToAction(an: AnomalyItem): ActionItem {
  if (an.actionKind === 'seal_target') {
    return {
      id: `seal_${an.targetKey}`,
      kind: 'seal_target',
      title: `重新禁止后台运行：${an.label}`,
      impactNote: an.sideEffect,
      rollbackNote: an.rollbackHint,
      requiresAdmin: true,
      payload: { targetKey: an.targetKey }
    };
  }
  return {
    id: killActionId(an.processName, an.processPath),
    kind: 'kill_process',
    title: `结束异常进程：${an.label} (${an.metricText})${an.processPath ? ` · ${an.processPath}` : ''}`,
    impactNote: an.sideEffect,
    rollbackNote: an.rollbackHint,
    requiresAdmin: false,
    payload: { processName: an.processName, ...(an.processPath ? { processPath: an.processPath } : {}) }
  };
}

export const STARTUP_SOURCE_LABEL: Record<StartupSource, string> = {
  run_user: '启动项',
  run_machine: '启动项 · 所有用户',
  run_machine32: '启动项 · 所有用户',
  folder_user: '启动文件夹',
  folder_common: '启动文件夹 · 所有用户',
  task: '计划任务',
  service: '系统服务',
  store: '应用商店应用'
};

export function startupToAction(item: StartupItem): ActionItem {
  const enable = !item.enabled;
  return {
    id: `startup_${item.id}`,
    kind: 'set_startup',
    title: `${enable ? '开启' : '关闭'}开机启动：${item.label}`,
    impactNote: enable
      ? '下次开机时自动启动。'
      : `下次开机不再自动启动，不卸载软件。${item.caution ? `注意：${item.caution}。` : ''}`,
    rollbackNote: '可在“更改记录”中恢复。',
    requiresAdmin: item.requiresAdmin,
    payload: { startupId: item.id, enable }
  };
}

export function killToAction(p: ProcessRow): ActionItem {
  const path = p.path || p.iconPath;
  return {
    id: killActionId(p.name, path),
    kind: 'kill_process',
    title: `结束程序：${p.label}${path ? ` · ${path}` : ''}`,
    impactNote: `结束 ${p.count} 个 ${p.name} 进程，未保存的内容会丢失。`,
    rollbackNote: '重新打开该程序即可。',
    requiresAdmin: false,
    payload: { processName: p.name, ...(path ? { processPath: path } : {}) }
  };
}

/** A program found on this machine, or a built-in one that is installed but not blocked yet. */
export function blockToAction(target: BackgroundApp | SealedTargetStatus): ActionItem {
  const isApp = 'folder' in target;
  return {
    id: `seal_${target.key}`,
    kind: 'seal_target',
    title: `禁止后台运行：${target.label}`,
    impactNote: isApp
      ? `结束后台进程，并关闭其开机启动、服务和计划任务，不卸载软件。${target.caution ? `注意：${target.caution}。` : ''}`
      : target.sideEffect,
    rollbackNote: isApp ? '可在“更改记录”中恢复。' : target.rollbackHint,
    requiresAdmin: true,
    payload: { targetKey: target.key }
  };
}
