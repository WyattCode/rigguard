import type { CategoryId, CleanId } from '../shared/types'
import type { IconName } from './Icon'
import type { BlockId } from './layout'

/** `line`: where a category is read from, said before anything has been read. */
export const META: Record<CategoryId, { title: string; line: string }> = {
  dev: { title: '开发工具', line: 'Xcode、模拟器、依赖缓存' },
  personal: { title: '个人文件', line: '桌面、文稿、下载、影片' },
  apps: { title: '应用', line: '“应用程序”文件夹' },
  cache: { title: '缓存和日志', line: '各软件的缓存、崩溃记录' },
  trash: { title: '废纸篓', line: '已删除、尚未清空的文件' },
}

/** What can be cleaned, in the words used for it everywhere. */
export const CLEAN_META: Record<CleanId, { title: string; line: string }> = {
  devcache: { title: '开发工具缓存', line: '下次安装或构建时会重新生成' },
  browser: { title: '浏览器缓存', line: '不含密码、Cookie 和历史记录' },
  logs: { title: '崩溃记录和过期日志', line: '超过两周没有更新的日志' },
  simulators: { title: '不可用的模拟器', line: '系统版本已移除，数据会一起删除' },
  trash: { title: '废纸篓', line: '清空后无法恢复' },
  leftovers: { title: '卸载残留的启动项', line: '软件已卸载，启动项还在' },
}

/** The same icon for the same thing, everywhere. */
export const ICON: Record<BlockId | CleanId, IconName> = { dev: 'dev', simulators: 'simulators', xcode: 'dev', deps: 'devcache', personal: 'personal', apps: 'apps', cache: 'cache', trash: 'trash', devcache: 'devcache', browser: 'browser', leftovers: 'leftovers', logs: 'logs' }
