import fs from 'fs';
import path from 'path';
import { getSnapshotsDir, setBlocked, setKept } from './config';
import { pathHasLink, writeFileAtomic } from './pathSafety';
import type { SnapshotRecord } from './types';

export interface RollbackAttempt {
  attemptId: string;
  doneActionIds: string[];
  blocked: { key: string; blocked: boolean }[];
  keptKeys: string[];
}

export interface RollbackJournal extends RollbackAttempt {
  snapshotId: string;
  carried?: RollbackAttempt[];
}

export type RollbackJournalVerifier = (
  record: SnapshotRecord,
  journal: RollbackJournal,
  attemptByActionId: ReadonlyMap<string, string>,
  compatible: (actionId: string, attemptId: string) => boolean
) => boolean | Promise<boolean>;
export type ReconcileResult = { status: 'none' | 'reconciled' | 'unverified' | 'error'; error?: string };

const ID_RE = /^\d{8}_\d{6}(?:_\d+)?$/;
const fileFor = (snapshotId: string) => path.join(getSnapshotsDir(), snapshotId, 'rollback-journal.json');
const snapshotFor = (snapshotId: string) => path.join(getSnapshotsDir(), snapshotId, 'snapshot.json');

function validatedAttempt(value: unknown): RollbackAttempt {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('恢复日志格式无效');
  const attempt = value as Partial<RollbackAttempt>;
  if (typeof attempt.attemptId !== 'string' || !/^[A-Za-z0-9-]{1,128}$/.test(attempt.attemptId)) throw new Error('恢复日志的尝试编号无效');
  if (!Array.isArray(attempt.doneActionIds) || !attempt.doneActionIds.every((id) => typeof id === 'string' && id.length > 0)) {
    throw new Error('恢复日志的完成项目无效');
  }
  if (new Set(attempt.doneActionIds).size !== attempt.doneActionIds.length) throw new Error('恢复日志包含重复项目');
  if (!Array.isArray(attempt.blocked) || !attempt.blocked.every((entry) => entry && typeof entry === 'object' && typeof entry.key === 'string' && entry.key.length > 0 && typeof entry.blocked === 'boolean')) {
    throw new Error('恢复日志的封禁状态无效');
  }
  if (!Array.isArray(attempt.keptKeys) || !attempt.keptKeys.every((key) => typeof key === 'string')) throw new Error('恢复日志的偏好状态无效');
  return attempt as RollbackAttempt;
}

function validated(value: unknown, requireDone = true): RollbackJournal {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('恢复日志格式无效');
  const journal = value as Partial<RollbackJournal>;
  if (typeof journal.snapshotId !== 'string' || !ID_RE.test(journal.snapshotId)) throw new Error('恢复日志的快照编号无效');
  if (journal.carried !== undefined && !Array.isArray(journal.carried)) throw new Error('恢复日志的携带尝试无效');
  const current = validatedAttempt(journal);
  const carried = (journal.carried ?? []).map(validatedAttempt);
  if (requireDone && ![...carried, current].some((attempt) => attempt.doneActionIds.length > 0)) {
    throw new Error('恢复日志的完成项目无效');
  }
  return {
    snapshotId: journal.snapshotId,
    ...current,
    ...(journal.carried !== undefined ? { carried } : {})
  };
}

export function rollbackAttemptMap(journal: RollbackJournal): {
  attemptByActionId: ReadonlyMap<string, string>;
  compatible: (actionId: string, attemptId: string) => boolean;
} {
  const attempts = [...(journal.carried ?? []), journal];
  const doneIndexes = new Map<string, number>();
  attempts.forEach((attempt, index) => {
    for (const actionId of attempt.doneActionIds) doneIndexes.set(actionId, index);
  });
  const attemptByActionId = new Map<string, string>();
  for (const [actionId, index] of doneIndexes) attemptByActionId.set(actionId, attempts[index].attemptId);
  return {
    attemptByActionId,
    compatible: (actionId, attemptId) => {
      const doneIndex = doneIndexes.get(actionId);
      if (doneIndex === undefined) return false;
      let itemIndex = -1;
      for (let index = attempts.length - 1; index >= 0; index--) {
        if (attempts[index].attemptId === attemptId) {
          itemIndex = index;
          break;
        }
      }
      return itemIndex >= 0;
    }
  };
}

function attemptFrom(journal: RollbackJournal): RollbackAttempt {
  return {
    attemptId: journal.attemptId,
    doneActionIds: journal.doneActionIds,
    blocked: journal.blocked,
    keptKeys: journal.keptKeys
  };
}

function readJournal(file: string): RollbackJournal | undefined {
  if (pathHasLink(file)) throw new Error('恢复日志路径包含链接');
  try {
    return validated(JSON.parse(fs.readFileSync(file, 'utf8')));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw e;
  }
}

/** Carry the complete standard-journal history forward when a new attempt replaces it. */
export function writeRollbackJournal(journal: RollbackJournal): RollbackJournal {
  const value = validated(journal, false);
  const file = fileFor(value.snapshotId);
  const previous = readJournal(file);
  let output = value;
  if (previous) {
    if (previous.snapshotId !== value.snapshotId) throw new Error('恢复日志与快照不匹配');
    output = {
      ...value,
      carried: [...(previous.carried ?? []), attemptFrom(previous), ...(value.carried ?? [])]
    };
  }
  output = validated(output);
  writeFileAtomic(file, JSON.stringify(output, null, 2));
  return output;
}

export function removeRollbackJournal(snapshotId: string): void {
  const file = fileFor(snapshotId);
  if (pathHasLink(file)) throw new Error('恢复日志路径包含链接');
  fs.rmSync(file, { force: true });
}

/** Merge configuration in attempt order; later blocked values win and kept keys remain additive. */
export function mergedRollbackConfig(journal: RollbackJournal): { blocked: { key: string; blocked: boolean }[]; keptKeys: string[] } {
  const blocked = new Map<string, boolean>();
  const keptKeys = new Set<string>();
  for (const attempt of [...(journal.carried ?? []), journal]) {
    for (const update of attempt.blocked) blocked.set(update.key, update.blocked);
    for (const key of attempt.keptKeys) keptKeys.add(key);
  }
  return { blocked: [...blocked].map(([key, value]) => ({ key, blocked: value })), keptKeys: [...keptKeys] };
}

/** Gives callers a distinct retryable evidence miss and a fail-closed validation error. */
export async function reconcileRollbackJournal(snapshotId: string, verify: RollbackJournalVerifier): Promise<ReconcileResult> {
  try {
    const journal = readJournal(fileFor(snapshotId));
    if (!journal) return { status: 'none' };
    if (journal.snapshotId !== snapshotId) throw new Error('恢复日志与快照不匹配');
    const snapshotPath = snapshotFor(snapshotId);
    if (pathHasLink(snapshotPath)) throw new Error('快照路径包含链接');
    const record = JSON.parse(fs.readFileSync(snapshotPath, 'utf8')) as SnapshotRecord;
    if (!record || record.id !== snapshotId || !Array.isArray(record.items)) throw new Error('快照格式无效');

    const { attemptByActionId, compatible } = rollbackAttemptMap(journal);
    for (const [actionId] of attemptByActionId) {
      const matches = record.items.filter((candidate) => candidate?.actionId === actionId);
      if (matches.length !== 1) throw new Error('恢复日志与快照尝试不匹配');
      if (!compatible(actionId, matches[0].rollbackAttemptId ?? '')) {
        if (matches[0].rollbackStatus === 'pending') return { status: 'unverified', error: '快照存在尚未写入日志的恢复意图，转入重试' };
        throw new Error('恢复日志与快照尝试不匹配');
      }
    }

    let verified = false;
    try {
      verified = await verify(record, journal, attemptByActionId, compatible);
    } catch (e) {
      return { status: 'unverified', error: e instanceof Error ? e.message : String(e) };
    }
    if (!verified) return { status: 'unverified', error: '当前证据无法确认恢复前状态，转入人工重试' };

    let changed = false;
    for (const [actionId] of attemptByActionId) {
      const item = record.items.find((candidate) => candidate.actionId === actionId)!;
      if (!item.restored || item.rollbackStatus !== 'confirmed' || item.rollbackAttemptId !== attemptByActionId.get(actionId)) {
        item.restored = true;
        item.rollbackStatus = 'confirmed';
        item.rollbackAttemptId = attemptByActionId.get(actionId);
        changed = true;
      }
    }
    const restored = record.items.every((item) => !item.reversible || item.restored);
    if (record.restored !== restored) {
      record.restored = restored;
      changed = true;
    }
    if (changed) writeFileAtomic(snapshotPath, JSON.stringify(record, null, 2));
    const config = mergedRollbackConfig(journal);
    for (const update of config.blocked) setBlocked(update.key, update.blocked);
    if (config.keptKeys.length > 0) setKept(config.keptKeys, true);
    removeRollbackJournal(snapshotId);
    return { status: 'reconciled' };
  } catch (e) {
    return { status: 'error', error: e instanceof Error ? e.message : String(e) };
  }
}
