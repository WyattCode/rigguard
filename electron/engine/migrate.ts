import fs from 'fs';
import path from 'path';
import os from 'os';

/**
 * The app used to be called RigGuard. Bring its settings, backups and theme choice
 * over to the iGuard folder on first launch. Copies only: the old folder is left
 * untouched, and anything already present under the new name is never overwritten.
 */
export function migrateLegacyData(): void {
  const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
  const from = path.join(appData, 'RigGuard');
  const to = path.join(appData, 'iGuard');
  if (!fs.existsSync(from)) return;

  for (const name of ['config.json', 'snapshots', 'Local Storage']) {
    const src = path.join(from, name);
    const dest = path.join(to, name);
    if (!fs.existsSync(src) || fs.existsSync(dest)) continue;
    // Copy to a temporary name first so an interrupted copy is retried next launch.
    const tmp = `${dest}.migrating`;
    try {
      fs.mkdirSync(to, { recursive: true });
      fs.rmSync(tmp, { recursive: true, force: true });
      fs.cpSync(src, tmp, { recursive: true });
      fs.renameSync(tmp, dest);
    } catch (err) {
      console.error(`iGuard: could not migrate ${name}`, err);
    }
  }
}
