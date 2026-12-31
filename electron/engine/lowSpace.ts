import fs from 'fs';
import path from 'path';
import { getRuntimeDir } from './config';

/** The one rule for when the system drive is nearly full, shared by the check and the background reminder. */
export const isLowSpace = (freeGb: number, totalGb: number): boolean =>
  Number.isFinite(freeGb) && Number.isFinite(totalGb) && totalGb > 0 && (freeGb < 20 || freeGb / totalGb < 0.08);

export interface Reminded {
  at: number;
  freeGb: number;
}

const AGAIN_AFTER_MS = 7 * 24 * 60 * 60 * 1000;
const AGAIN_BELOW_GB = 2;

/** Say it once, then again only when it has got clearly worse or a week has gone by. */
export function shouldRemind(freeGb: number, totalGb: number, last: Reminded | null, now: number): boolean {
  if (!isLowSpace(freeGb, totalGb)) return false;
  if (!last) return true;
  return last.freeGb - freeGb >= AGAIN_BELOW_GB || now - last.at >= AGAIN_AFTER_MS;
}

/** Free and total size of the system drive in GB, or null when Windows will not say. */
export function systemDrive(): { drive: string; freeGb: number; totalGb: number } | null {
  try {
    const drive = process.env.SystemDrive?.match(/^([a-zA-Z]:)/)?.[1] || process.env.SystemRoot?.match(/^([a-zA-Z]:)/)?.[1];
    if (!drive) return null;
    const disk = fs.statfsSync(`${drive}\\`);
    const gb = (blocks: number) => Math.round(((blocks * disk.bsize) / 1024 ** 3) * 10) / 10;
    return { drive, freeGb: gb(disk.bavail), totalGb: gb(disk.blocks) };
  } catch {
    return null;
  }
}

const file = () => path.join(getRuntimeDir(), 'low-space.json');

export function lastReminded(): Reminded | null {
  try {
    const v = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return typeof v?.at === 'number' && Number.isFinite(v.at) && typeof v?.freeGb === 'number' && Number.isFinite(v.freeGb)
      ? v
      : null;
  } catch {
    return null;
  }
}

export function saveReminded(r: Reminded): void {
  try {
    fs.writeFileSync(file(), JSON.stringify(r), 'utf8');
  } catch {
    // Not being able to remember only means the reminder may repeat.
  }
}
