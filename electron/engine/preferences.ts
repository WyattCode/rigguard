import type { StartupItem, SystemScanReport } from './types';

export interface PreferenceEvidence {
  names: Set<string>;
  aliases: Set<string>;
}

const startupKey = (item: StartupItem) => item.programKey || item.id.toLowerCase();
const add = (index: Map<string, PreferenceEvidence>, key: string, names: Iterable<string>) => {
  if (!key) return;
  const entry = index.get(key) ?? { names: new Set<string>(), aliases: new Set<string>() };
  for (const name of names) if (name) entry.names.add(name.toLowerCase());
  index.set(key, entry);
};
const link = (index: Map<string, PreferenceEvidence>, a: string, b: string) => {
  add(index, a, []);
  add(index, b, []);
  index.get(a)!.aliases.add(b);
  index.get(b)!.aliases.add(a);
};

/** Keys and display names that the current main-process report actually knows. */
export function preferenceEvidence(report: SystemScanReport): Map<string, PreferenceEvidence> {
  const index = new Map<string, PreferenceEvidence>();
  for (const item of report.startup) add(index, startupKey(item), [item.label, item.name]);
  for (const app of [...report.apps, ...report.discoveredApps]) {
    add(index, app.folder.toLowerCase(), [app.label, app.publisher, ...app.processNames, ...app.serviceNames]);
  }
  for (const target of report.sealedTargets) {
    add(index, `builtin:${target.key}`, [target.label, target.key, ...target.processNames, ...target.serviceNames]);
  }
  for (const process of report.processes) add(index, `proc:${process.name.toLowerCase()}`, [process.label, process.name]);
  for (const anomaly of report.anomalies) add(index, `proc:${anomaly.processName.toLowerCase()}`, [anomaly.label, anomaly.processName]);
  for (const target of report.sealedTargets) {
    const own = new Set((target.startupEntries ?? []).map((entry) => entry.id));
    for (const item of report.startup) if (own.has(item.id)) link(index, `builtin:${target.key}`, startupKey(item));
  }
  return index;
}

export function knownProcessNames(report: SystemScanReport): Set<string> {
  const names = new Set<string>();
  for (const process of report.processes) names.add(process.name.toLowerCase());
  for (const app of [...report.apps, ...report.discoveredApps]) for (const name of app.processNames) names.add(name.toLowerCase());
  for (const target of report.sealedTargets) for (const name of target.processNames) names.add(name.toLowerCase());
  return names;
}

export function runningProcessNames(report: SystemScanReport): Set<string> {
  return new Set(report.processes.map((process) => process.name.toLowerCase()));
}

export function validPreferenceKey(index: Map<string, PreferenceEvidence>, key: string, existing: Iterable<string> = []): boolean {
  if (!key) return false;
  if (index.has(key)) return true;
  for (const entry of index.values()) if (entry.aliases.has(key)) return true;
  for (const old of existing) if (old === key) return true;
  return false;
}

export function validPreferenceName(index: Map<string, PreferenceEvidence>, key: string, name: string, existing: Iterable<{ key: string; name: string }> = []): boolean {
  if (!name) return false;
  const lower = name.toLowerCase();
  const entry = index.get(key);
  if (entry?.names.has(lower)) return true;
  for (const candidate of index.values()) if (candidate.aliases.has(key) && candidate.names.has(lower)) return true;
  for (const old of existing) if (old.key === key && old.name.toLowerCase() === lower) return true;
  return false;
}
