import type { ActionItem, AnomalyItem, BackgroundApp, CacheItem, ProcessRow, SealedTargetStatus, StartupItem, StartupSource } from '../../electron/engine/types';

/**
 * Turns a live anomaly into the queueable action the executor understands.
 * Shared by the overview and the process page so both build identical ids/payloads.
 */
export function anomalyToAction(an: AnomalyItem): ActionItem {
  if (an.actionKind === 'seal_target') {
    return {
      id: an.id,
      kind: 'seal_target',
      title: `重新禁止后台运行：${an.title.replace('已拦住的程序又在运行：', '')}`,
      impactNote: an.sideEffect,
      rollbackNote: an.rollbackHint,
      requiresAdmin: true,
      payload: { targetKey: an.targetKey }
    };
  }
  return {
    id: an.id,
    kind: 'kill_process',
    title: `结束异常进程：${an.processName} (${an.metricText})`,
    impactNote: an.sideEffect,
    rollbackNote: an.rollbackHint,
    requiresAdmin: false,
    payload: { processName: an.processName }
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

export function cacheToAction(c: CacheItem): ActionItem {
  return {
    id: `cache_${c.id}`,
    kind: 'clean_cache',
    title: `清理 ${c.name} (${c.sizeMb} MB)`,
    impactNote: c.riskNote,
    rollbackNote: '文件清理不可撤销（不影响软件本体与账号登录态）',
    requiresAdmin: c.requiresAdmin,
    payload: { cacheId: c.id }
  };
}

export function startupToAction(item: StartupItem): ActionItem {
  const enable = !item.enabled;
  return {
    id: `startup_${item.id}`,
    kind: 'set_startup',
    title: `${enable ? '开启' : '关闭'}开机启动：${item.label}`,
    impactNote: enable
      ? '下次开机时它会重新自动启动。'
      : `下次开机不再自动启动；不会卸载软件，需要时手动打开即可。${item.caution ? `注意：${item.caution}。` : ''}`,
    rollbackNote: '可在「更改记录」恢复原来的开机启动设置。',
    requiresAdmin: item.requiresAdmin,
    payload: { startupId: item.id, enable }
  };
}

export function killToAction(p: ProcessRow): ActionItem {
  return {
    id: `proc_${p.name}`,
    kind: 'kill_process',
    title: `结束程序：${p.label}`,
    impactNote: `结束 ${p.count} 个 ${p.name} 进程，没保存的内容会丢失。`,
    rollbackNote: '需要时重新打开软件即可。',
    requiresAdmin: false,
    payload: { processName: p.name }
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
      ? `结束它的后台进程，并关掉它的开机自启、服务和计划任务；不会卸载软件。${target.caution ? `注意：${target.caution}。` : ''}`
      : target.sideEffect,
    rollbackNote: isApp ? '可在「更改记录」一键恢复。' : target.rollbackHint,
    requiresAdmin: true,
    payload: { targetKey: target.key }
  };
}
