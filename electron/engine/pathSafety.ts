import fs from 'fs';
import path from 'path';
import { randomUUID } from 'crypto';

/** True when any existing component of a path is a symbolic link or junction. */
export function pathHasLink(target: string): boolean {
  const resolved = path.resolve(target);
  const root = path.parse(resolved).root;
  let current = root;
  for (const part of resolved.slice(root.length).split(path.sep).filter(Boolean)) {
    current = path.join(current, part);
    try {
      if (fs.lstatSync(current).isSymbolicLink()) return true;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') continue;
      // An unreadable component is not safe to write through.
      return true;
    }
  }
  return false;
}

/** Write through a same-directory temporary file and atomically replace the destination. */
export function writeFileAtomic(file: string, content: string): void {
  const dir = path.dirname(file);
  if (pathHasLink(dir) || pathHasLink(file)) throw new Error('file path is linked');
  const temp = path.join(dir, `.${path.basename(file)}.${process.pid}.${randomUUID()}.tmp`);
  try {
    fs.writeFileSync(temp, content, { encoding: 'utf8', flag: 'wx' });
    if (pathHasLink(dir) || pathHasLink(file)) throw new Error('file path changed during write');
    fs.renameSync(temp, file);
  } finally {
    try { fs.rmSync(temp, { force: true }); } catch { /* best-effort temporary cleanup */ }
  }
}

/** Keep the original bytes under a new name; never overwrite an earlier backup or follow a link. */
export function backupCorruptFile(file: string): string {
  const dir = path.dirname(file);
  if (pathHasLink(dir) || pathHasLink(file)) throw new Error('file path is linked');
  for (;;) {
    const backup = `${file}.corrupt-${Date.now()}-${randomUUID()}`;
    try {
      fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'EEXIST') continue;
      throw e;
    }
    if (pathHasLink(dir) || pathHasLink(file) || pathHasLink(backup)) {
      throw new Error('file path changed during backup');
    }
    return backup;
  }
}

/** Refuse to copy a tree containing links; following one could migrate data into another location. */
export function treeHasLink(root: string): boolean {
  let st: fs.Stats;
  try {
    st = fs.lstatSync(root);
  } catch {
    return true;
  }
  if (st.isSymbolicLink()) return true;
  if (!st.isDirectory()) return false;
  let entries: string[];
  try {
    entries = fs.readdirSync(root);
  } catch {
    return true;
  }
  for (const entry of entries) {
    const full = path.join(root, entry);
    let st: fs.Stats;
    try {
      st = fs.lstatSync(full);
    } catch {
      return true;
    }
    if (st.isSymbolicLink()) return true;
    if (st.isDirectory() && treeHasLink(full)) return true;
  }
  return false;
}
