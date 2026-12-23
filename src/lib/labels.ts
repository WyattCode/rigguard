/**
 * User-facing vocabulary, kept in one place so the navigation, page titles,
 * overview rows and the Ctrl K palette always say the same thing.
 *
 * Naming rule for page names (modelled on Windows Settings): a short noun phrase of
 * 2-4 characters, one concept each, parallel in form, neutral in tone - no verbs, no slang.
 * Everything else: say what the user gets or does, not how the engine works.
 *   封印 -> 禁止后台运行 / 已拦住 · 护栏 -> 性能优化 · 快照 -> 备份 · 回滚 -> 撤销
 *   UAC -> 管理员确认 · Diff -> 更改内容
 */
export type PageId = 'overview' | 'toolbox' | 'services' | 'startup' | 'temp' | 'tuning' | 'rollback' | 'settings';

/** The pages kept inside the toolbox. */
export const TOOL_PAGES: PageId[] = ['services', 'startup', 'temp', 'tuning'];

export const PAGE_LABEL: Record<PageId, string> = {
  overview: '首页',
  toolbox: '工具箱',
  services: '后台程序',
  startup: '开机启动',
  temp: '空间清理',
  tuning: '性能优化',
  rollback: '更改记录',
  settings: '设置'
};

/** One short sentence per page: what is this for? (shown under the page title and in Ctrl K) */
export const PAGE_PURPOSE: Record<PageId, string> = {
  overview: '体检一次，找出慢在哪里，一键处理',
  toolbox: '想自己动手时，从这里进',
  services: '看谁在占用电脑，让不需要的程序别再偷偷运行',
  startup: '决定哪些程序开机时自动启动',
  temp: '清掉能放心删的垃圾文件，保留能让电脑更快的缓存',
  tuning: '调整 Windows 自带的省电和休眠设置，让台式机更稳',
  rollback: '看改过什么；每次修改前都会自动备份，改错了随时撤销',
  settings: '外观、后台守护和定期清理'
};

/** Windows asks for administrator approval; we batch these into a single prompt. */
export const ADMIN_ONE = '需管理员确认 1 次';
export const ADMIN_NONE = '无需管理员权限';
