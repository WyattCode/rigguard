import fs from 'fs';
import os from 'os';
import path from 'path';
import type { SpaceEntry, SpaceReport } from './types';

const BIG_FILE_BYTES = 200 * 1024 * 1024;
const BUDGET_MS = 25000;
const mb = (bytes: number) => Math.round(bytes / (1024 * 1024));

/** Read-only: which folders and files take the most room. Nothing here deletes anything. */
export async function analyzeSpace(): Promise<SpaceReport> {
  const home = os.homedir();
  const roots = [
    ['下载', path.join(home, 'Downloads')],
    ['桌面', path.join(home, 'Desktop')],
    ['文档', path.join(home, 'Documents')],
    ['视频', path.join(home, 'Videos')],
    ['图片', path.join(home, 'Pictures')],
    ['应用数据（本机）', path.join(home, 'AppData', 'Local')],
    ['应用数据（漫游）', path.join(home, 'AppData', 'Roaming')],
    ['已安装程序', process.env.ProgramFiles || 'C:\\Program Files'],
    ['已安装程序（32 位）', process.env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)'],
    ['程序公共数据', process.env.ProgramData || 'C:\\ProgramData']
  ];

  const deadline = Date.now() + BUDGET_MS;
  const files: SpaceEntry[] = [];
  let partial = false;

  // Each root gets its own share of the budget so one huge tree cannot starve the rest.
  async function measure(root: string, stopAt: number): Promise<{ bytes: number; cut: boolean; unreadable: boolean }> {
    let total = 0;
    let cut = false;
    let unreadable = false;
    const stack = [root];
    while (stack.length > 0) {
      if (Date.now() >= stopAt) {
        partial = true;
        cut = true;
        break;
      }
      const dir = stack.pop()!;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        // Any unreadable directory makes the total a lower bound, not an empty or complete folder.
        unreadable = true;
        continue;
      }
      const sizes = await Promise.all(
        entries.map(async (e) => {
          const full = path.join(dir, e.name);
          if (e.isSymbolicLink()) return 0;
          if (e.isDirectory()) {
            stack.push(full);
            return 0;
          }
          try {
            const st = await fs.promises.stat(full);
            if (st.size >= BIG_FILE_BYTES) files.push({ path: full, name: e.name, sizeMb: mb(st.size) });
            return st.size;
          } catch {
            unreadable = true;
            return 0;
          }
        })
      );
      total += sizes.reduce((a, b) => a + b, 0);
    }
    // The last read can finish after the deadline when the stack is already empty.
    if (Date.now() >= stopAt) {
      partial = true;
      cut = true;
    }
    return { bytes: total, cut, unreadable };
  }

  const folders: SpaceEntry[] = [];
  for (let i = 0; i < roots.length; i++) {
    const [name, dir] = roots[i];
    const remaining = deadline - Date.now();
    const share = remaining > 0 ? Math.max(1500, remaining / (roots.length - i)) : 0;
    const { bytes, cut, unreadable } = await measure(dir, Date.now() + share);
    if (unreadable) partial = true;
    if (mb(bytes) > 0 || unreadable || cut) folders.push({ path: dir, name, sizeMb: mb(bytes), partial: cut || unreadable });
  }
  folders.sort((a, b) => b.sizeMb - a.sizeMb);
  files.sort((a, b) => b.sizeMb - a.sizeMb);
  return { folders, files: files.slice(0, 20), partial };
}
