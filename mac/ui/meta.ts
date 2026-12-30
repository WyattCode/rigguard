import type { CategoryId } from '../shared/types'

/** `line`: where a category is read from, said before anything has been read. */
export const META: Record<CategoryId, { title: string; line: string }> = {
  dev: { title: '开发工具', line: 'Xcode、模拟器、依赖缓存' },
  apps: { title: '应用', line: '“应用程序”文件夹' },
  personal: { title: '个人文件', line: '桌面、文稿、下载、影片' },
  cache: { title: '缓存和日志', line: '各软件的缓存、崩溃记录' },
  trash: { title: '废纸篓', line: '还没清空的文件' },
}
