import fs from 'fs';
import path from 'path';
import { getDataDir } from './config';
import type { MetricPoint } from './types';

const MAX_POINTS = 200;
const MIN_GAP_MS = 10 * 60 * 1000;
/** Raise this whenever the startup count starts including or leaving out something. */
export const COUNTED_AS = 2;

const file = () => path.join(getDataDir(), 'history.json');

function load(): MetricPoint[] {
  try {
    const list = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return Array.isArray(list) ? (list as MetricPoint[]) : [];
  } catch {
    return [];
  }
}

/**
 * Keeps the very first reading (the "before" in before/after) plus the most recent ones.
 * Readings taken close together replace each other so rescans do not push history out.
 */
export function recordMetrics(point: MetricPoint, complete: boolean): MetricPoint[] {
  const list = load();
  // A reading with holes in it would become a false "before".
  if (!complete) return list;
  const last = list[list.length - 1];
  if (list.length > 1 && last && Date.parse(point.t) - Date.parse(last.t) < MIN_GAP_MS) list[list.length - 1] = point;
  else list.push(point);
  // The first reading counted the way it is counted now is the one later readings are compared with.
  const base = list.findIndex((p) => p.countedAs === COUNTED_AS);
  while (list.length > MAX_POINTS) list.splice(base === 1 ? 2 : 1, 1);
  fs.writeFileSync(file(), JSON.stringify(list), 'utf8');
  return list;
}

/** Makes the next reading the new "before". */
export function resetMetrics(): void {
  fs.rmSync(file(), { force: true });
}
