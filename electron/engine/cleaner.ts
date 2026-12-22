import fs from 'fs';
import path from 'path';
import { getCacheCatalog } from './scanner';
import { DailyCleanResult } from './types';

const PROTECTED_NAME_RE = /gemini|antigravity|claude|codex|rigguard|iguard/i;

function safeCleanDirectory(dirPath: string, minAgeMinutes: number): { deletedFiles: number; freedBytes: number } {
  let deletedFiles = 0;
  let freedBytes = 0;
  if (!fs.existsSync(dirPath)) return { deletedFiles, freedBytes };

  const cutoffMs = Date.now() - minAgeMinutes * 60 * 1000;

  function walk(current: string, isRoot: boolean): boolean {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(current, { withFileTypes: true });
    } catch {
      return false;
    }

    let allEmpty = true;
    for (const entry of entries) {
      if (isRoot && PROTECTED_NAME_RE.test(entry.name)) {
        allEmpty = false;
        continue;
      }
      const fullPath = path.join(current, entry.name);
      try {
        if (entry.isSymbolicLink()) {
          allEmpty = false;
          continue;
        }
        if (entry.isDirectory()) {
          const childEmpty = walk(fullPath, false);
          if (childEmpty) {
            const st = fs.statSync(fullPath);
            if (st.mtimeMs < cutoffMs) {
              fs.rmdirSync(fullPath);
            } else {
              allEmpty = false;
            }
          } else {
            allEmpty = false;
          }
        } else if (entry.isFile()) {
          const st = fs.statSync(fullPath);
          if (st.mtimeMs < cutoffMs) {
            fs.unlinkSync(fullPath);
            deletedFiles++;
            freedBytes += st.size;
          } else {
            allEmpty = false;
          }
        }
      } catch {
        // Locked by an active process — skip cleanly
        allEmpty = false;
      }
    }
    return allEmpty;
  }

  walk(dirPath, true);
  return { deletedFiles, freedBytes };
}

function measureDirMb(dirPath: string): number {
  if (!fs.existsSync(dirPath)) return 0;
  let sum = 0;
  const stack = [dirPath];
  const deadline = Date.now() + 1200;
  while (stack.length > 0 && Date.now() < deadline) {
    const curr = stack.pop()!;
    try {
      for (const entry of fs.readdirSync(curr, { withFileTypes: true })) {
        const p = path.join(curr, entry.name);
        if (entry.isDirectory()) stack.push(p);
        else if (entry.isFile()) {
          try {
            sum += fs.statSync(p).size;
          } catch {
            // ignore
          }
        }
      }
    } catch {
      // ignore
    }
  }
  return Math.round((sum / (1024 * 1024)) * 10) / 10;
}

export function runSafeDailyClean(): DailyCleanResult {
  const catalog = getCacheCatalog();
  const safeUserIds = ['user_temp', 'crash_dumps', 'user_wer'];
  let totalFiles = 0;
  let totalBytes = 0;

  for (const id of safeUserIds) {
    const entry = catalog.find((c) => c.id === id);
    if (!entry) continue;
    const minAge = id === 'user_temp' ? 10 : 0;
    const r = safeCleanDirectory(entry.path, minAge);
    totalFiles += r.deletedFiles;
    totalBytes += r.freedBytes;
  }

  const tempEntry = catalog.find((c) => c.id === 'user_temp');
  const remainingTempMb = tempEntry ? measureDirMb(tempEntry.path) : 0;
  const freedMb = Math.round((totalBytes / (1024 * 1024)) * 10) / 10;

  return {
    success: true,
    deletedFiles: totalFiles,
    freedMb,
    remainingTempMb,
    message:
      totalFiles > 0
        ? `已安全清理 ${totalFiles} 个过期临时/转储文件，释放 ${freedMb} MB（%TEMP% 剩余 ${remainingTempMb} MB）`
        : `临时目录已经很干净，无需清理（%TEMP% 当前 ${remainingTempMb} MB）`
  };
}

export function cleanUserCacheById(cacheId: string): { deletedFiles: number; freedMb: number } {
  const entry = getCacheCatalog().find((c) => c.id === cacheId);
  if (!entry || entry.requiresAdmin) {
    return { deletedFiles: 0, freedMb: 0 };
  }
  const minAge = cacheId === 'user_temp' ? 10 : 0;
  const r = safeCleanDirectory(entry.path, minAge);
  return {
    deletedFiles: r.deletedFiles,
    freedMb: Math.round((r.freedBytes / (1024 * 1024)) * 10) / 10
  };
}
