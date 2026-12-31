import fs from 'fs';
import path from 'path';
import { getDataDir } from './config';
import { backupCorruptFile, writeFileAtomic } from './pathSafety';
import type { MetricPoint } from './types';

const MAX_POINTS = 200;
const MIN_GAP_MS = 10 * 60 * 1000;
/** Raise this whenever the startup count starts including or leaving out something. */
export const COUNTED_AS = 2;

const file = () => path.join(getDataDir(), 'history.json');
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const isMetricPoint = (value: unknown): value is MetricPoint => {
  if (!value || typeof value !== 'object') return false;
  const point = value as Partial<MetricPoint>;
  return (
    typeof point.t === 'string' &&
    !Number.isNaN(Date.parse(point.t)) &&
    finite(point.processCount) &&
    finite(point.freeRamGb) &&
    finite(point.cFreeGb) &&
    finite(point.startupOn) &&
    (point.countedAs === undefined || finite(point.countedAs))
  );
};

function load(): { list: MetricPoint[]; corrupt: boolean; readable: boolean } {
  let text: string;
  try {
    text = fs.readFileSync(file(), 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { list: [], corrupt: false, readable: true };
    // An unreadable existing file is not a missing history and must not be replaced.
    return { list: [], corrupt: false, readable: false };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Damaged beyond reading: keep the raw bytes before the cleaned list replaces them.
    return { list: [], corrupt: true, readable: true };
  }
  if (!Array.isArray(parsed)) return { list: [], corrupt: true, readable: true };
  const valid = parsed.filter(isMetricPoint);
  return { list: valid, corrupt: valid.length !== parsed.length, readable: true };
}

/**
 * Keeps the very first reading (the "before" in before/after) plus the most recent ones.
 * Readings taken close together replace each other so rescans do not push history out.
 */
export function recordMetrics(point: MetricPoint, complete: boolean): MetricPoint[] {
  const { list, corrupt, readable } = load();
  // A reading with holes in it would become a false "before". An unreadable file is left alone too.
  if (!complete || !readable) return list;
  // Keep a copy of the damaged file before it is replaced by the cleaned list; an incomplete scan
  // does not rewrite the file, so backing up there would pile copies up on every pass.
  if (corrupt) {
    try {
      backupCorruptFile(file());
    } catch {
      // Without the original bytes, recording must not replace the damaged file.
      return list;
    }
  }
  const last = list[list.length - 1];
  if (list.length > 1 && last && Date.parse(point.t) - Date.parse(last.t) < MIN_GAP_MS) list[list.length - 1] = point;
  else list.push(point);
  // The first reading counted the way it is counted now is the one later readings are compared with.
  while (list.length > MAX_POINTS) {
    const base = list.findIndex((p) => p.countedAs === COUNTED_AS);
    list.splice(base === 1 ? 2 : 1, 1);
  }
  try {
    writeFileAtomic(file(), JSON.stringify(list));
  } catch {
    // History is only a convenience; a failed write must not fail the scan.
  }
  return list;
}
