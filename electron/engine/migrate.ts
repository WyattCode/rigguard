import fs from 'fs';
import path from 'path';
import os from 'os';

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
 * seen while the guard was on) and must not come back from the old folder.
 *
 * Returns the zoom for the first window, 0 for none.
 */
export function migrateLegacyData(): number {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  // iGuard already took over what RigGuard had, so the older folder only counts without it.
  const from = ['iGuard', 'RigGuard'].map((name) => path.join(appData, name)).find((dir) => fs.existsSync(dir));
  const to = path.join(appData, 'iSweep');
  const done = path.join(to, '.migrated');
  if (!from || fs.existsSync(done)) return 0;

  let whole = true;
  for (const name of ITEMS) {
    const src = path.join(from, name);
    const dest = path.join(to, name);
    if (!fs.existsSync(src) || fs.existsSync(dest)) continue;
    // Copy to a temporary name first so an interrupted copy is retried next launch.
    const tmp = `${dest}.migrating`;
    try {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.cpSync(src, tmp, { recursive: true });
      fs.renameSync(tmp, dest);
    } catch (err) {
      whole = false;
      console.error(`iSweep: could not migrate ${name}`, err);
    }
  }
  try {
    fs.mkdirSync(to, { recursive: true });
    if (whole) fs.writeFileSync(done, '');
  } catch (err) {
    console.error('iSweep: could not note the migration', err);
  }
  return oldZoom(from);
}
