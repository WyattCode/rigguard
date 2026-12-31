import fs from 'fs';
import path from 'path';
import os from 'os';
import { pathHasLink, treeHasLink } from './pathSafety';

const ITEMS = [
  'config.json',
  'targets.json',
  'history.json',
  'junk-log.json',
  'focus.json',
  'snapshots',
  'runtime/low-space.json',
  'runtime/startup-seen.json',
  'Local Storage'
];

/**
 * The zoom the old window was left at, 0 when it was never changed. Chromium files it under the page's
 * full path and a number made from the data folder; both change with the name, so copying is no use.
 */
function oldZoom(dir: string): number {
  try {
    const prefs = JSON.parse(fs.readFileSync(path.join(dir, 'Preferences'), 'utf8'));
    for (const levels of Object.values<Record<string, number>>(prefs.partition?.per_host_zoom_levels ?? {})) {
      const page = Object.keys(levels).find((key) => key.endsWith('/dist/index.html'));
      // Chromium counts in steps of 20%.
      if (page && Number.isFinite(levels[page])) return 1.2 ** levels[page];
    }
  } catch {
    // Never written, or not readable: the window opens at 100%.
  }
  return 0;
}

/**
 * The app used to be called RigGuard, then iGuard. Bring its settings, backups, records and what
 * the window remembers over to the iSweep folder on first launch. Copies only: the old folder is
 * left untouched, and anything already present under the new name is never overwritten.
 *
 * Done once: some of these files are deleted on purpose later (usage history, the startup entries
 * seen while the guard was on) and must not come back from the old folder. Until every item succeeds,
 * both old names are retried: iGuard first, then RigGuard fills any gaps without replacing new data.
 *
 * Returns the zoom for the first window, 0 for none.
 */
export interface MigrationResult {
  zoom: number;
  error?: string;
}

export function migrateLegacyData(): MigrationResult {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const from = ['iGuard', 'RigGuard'].map((name) => path.join(appData, name)).filter((dir) => {
    try {
      fs.lstatSync(dir);
      return true;
    } catch (e) {
      return (e as NodeJS.ErrnoException).code !== 'ENOENT';
    }
  });
  const to = path.join(appData, 'iSweep');
  const done = path.join(to, '.migrated');
  // In particular, the uninstaller can run elevated. Never copy through a link in either tree.
  // lstat-based checks also catch dangling links, for which existsSync is false.
  if (from.length === 0) return { zoom: 0 };
  if (pathHasLink(done) || pathHasLink(to)) return { zoom: 0, error: '数据目录包含链接，无法确认旧数据迁移。' };
  if (fs.existsSync(done)) {
    try {
      if (!fs.lstatSync(done).isFile()) return { zoom: 0, error: '迁移完成标记不是常规文件，旧数据可能尚未迁移。' };
    } catch (e) {
      return { zoom: 0, error: `无法读取迁移完成标记：${e instanceof Error ? e.message : String(e)}` };
    }
    return { zoom: 0 };
  }

  let whole = true;
  let failure = '';
  const fail = (name: string) => {
    whole = false;
    failure ||= `旧数据 ${name} 未能迁移，请检查旧版本目录后重试。`;
  };
  for (const source of from) {
    for (const name of ITEMS) {
      const src = path.join(source, name);
      const dest = path.join(to, name);
      if (pathHasLink(src) || pathHasLink(dest)) {
        fail(name);
        console.error(`iSweep: refused to migrate linked data ${name}`);
        continue;
      }
      if (!fs.existsSync(src)) continue;
      if (treeHasLink(src) || (fs.existsSync(dest) && treeHasLink(dest))) {
        fail(name);
        console.error(`iSweep: refused to migrate linked data ${name}`);
        continue;
      }
      try {
        const srcStat = fs.lstatSync(src);
        let destStat: fs.Stats | null = null;
        try {
          destStat = fs.lstatSync(dest);
        } catch (e) {
          if ((e as NodeJS.ErrnoException).code !== 'ENOENT') throw e;
        }
        if (destStat && srcStat.isDirectory() !== destStat.isDirectory()) {
          throw new Error('destination type conflicts with source');
        }
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        if (pathHasLink(dest)) throw new Error('destination contains a link');
        if (destStat) {
          // Existing files win; a directory is merged one missing child at a time.
          fs.cpSync(src, dest, { recursive: true, force: false, errorOnExist: false });
        } else {
          // Copy a new item to a temporary name first so an interrupted copy is retried next launch.
          const tmp = `${dest}.migrating`;
          if (pathHasLink(tmp)) throw new Error('temporary destination contains a link');
          fs.rmSync(tmp, { recursive: true, force: true });
          fs.cpSync(src, tmp, { recursive: true, force: false, errorOnExist: false });
          if (pathHasLink(dest) || pathHasLink(tmp)) throw new Error('destination contains a link');
          fs.renameSync(tmp, dest);
        }
        if (pathHasLink(dest)) throw new Error('destination contains a link');
      } catch (err) {
        fail(name);
        console.error(`iSweep: could not migrate ${name}`, err);
      }
    }
  }
  try {
    if (pathHasLink(to) || pathHasLink(done)) throw new Error('data directory contains a link');
    fs.mkdirSync(to, { recursive: true });
    if (whole) fs.writeFileSync(done, '');
  } catch (err) {
    fail('完成标记');
    console.error('iSweep: could not note the migration', err);
  }
  return { zoom: from.length > 0 ? oldZoom(from[0]) : 0, ...(failure ? { error: failure } : {}) };
}
