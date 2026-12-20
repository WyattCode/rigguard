import fs from 'fs';
import path from 'path';
import { getSnapshotsDir, SEALED_TARGET_DEFS } from './config';
import { cleanUserCacheById } from './cleaner';
import { runPsElevated, runPsReadOnly } from './powershell';
import { getCacheCatalog } from './scanner';
import { ActionItem, ExecuteResult, SnapshotItemRecord, SnapshotRecord } from './types';

function makeSnapshotId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function buildSealTargetPs(targetKey: string): string {
  const def = SEALED_TARGET_DEFS.find((t) => t.key === targetKey);
  if (!def) return '';
  const lines: string[] = [`Write-Output ">>> Sealing target: ${def.label}"`];

  for (const tf of def.taskFilters) {
    if (tf.includes('*')) {
      if (tf.startsWith('\\')) {
        const prefix = tf.replace('*', '');
        lines.push(
          `Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -like '${prefix}*' } | ForEach-Object { Stop-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction SilentlyContinue; Disable-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction SilentlyContinue | Out-Null }`
        );
      } else {
        lines.push(
          `Get-ScheduledTask -TaskName '${tf}' -ErrorAction SilentlyContinue | ForEach-Object { Stop-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction SilentlyContinue; Disable-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction SilentlyContinue | Out-Null }`
        );
      }
    } else {
      const idx = tf.lastIndexOf('\\');
      const tp = tf.slice(0, idx + 1);
      const tn = tf.slice(idx + 1);
      lines.push(
        `Stop-ScheduledTask -TaskPath '${tp}' -TaskName '${tn}' -ErrorAction SilentlyContinue; Disable-ScheduledTask -TaskPath '${tp}' -TaskName '${tn}' -ErrorAction SilentlyContinue | Out-Null`
      );
    }
  }

  for (const sn of def.serviceNames) {
    lines.push(
      `if (Get-Service -Name '${sn}' -ErrorAction SilentlyContinue) { Set-Service -Name '${sn}' -StartupType ${def.serviceMode} -ErrorAction SilentlyContinue; Stop-Service -Name '${sn}' -Force -ErrorAction SilentlyContinue }`
    );
  }

  if (def.startupRunNames && def.startupRunNames.length > 0) {
    lines.push(`$__dis = [byte[]](0x03,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)`);
    for (const rn of def.startupRunNames) {
      lines.push(
        `Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run' -Name '${rn}' -Value $__dis -ErrorAction SilentlyContinue`
      );
    }
  }

  if (def.uwpPaths && def.uwpPaths.length > 0) {
    for (const up of def.uwpPaths) {
      lines.push(
        `if (Test-Path '${up}') { Set-ItemProperty -Path '${up}' -Name 'State' -Value 1 -ErrorAction SilentlyContinue }`
      );
    }
  }

  if (def.processNames.length > 0) {
    const names = def.processNames.map((n) => `'${n}'`).join(',');
    lines.push(`Stop-Process -Name ${names} -Force -ErrorAction SilentlyContinue`);
  }

  return lines.join('\n');
}

function buildRollbackPsForItem(item: SnapshotItemRecord): string {
  if (item.kind === 'seal_target') {
    const targetKey = String(item.payload.targetKey || '');
    const def = SEALED_TARGET_DEFS.find((t) => t.key === targetKey);
    if (!def) return '';
    const lines: string[] = [`Write-Output "<<< Rolling back target: ${def.label}"`];
    for (const sn of def.serviceNames) {
      lines.push(
        `if (Get-Service -Name '${sn}' -ErrorAction SilentlyContinue) { Set-Service -Name '${sn}' -StartupType Automatic -ErrorAction SilentlyContinue; Start-Service -Name '${sn}' -ErrorAction SilentlyContinue }`
      );
    }
    for (const tf of def.taskFilters) {
      if (tf.includes('*')) {
        if (tf.startsWith('\\')) {
          const prefix = tf.replace('*', '');
          lines.push(
            `Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -like '${prefix}*' } | Enable-ScheduledTask -ErrorAction SilentlyContinue | Out-Null`
          );
        } else {
          lines.push(
            `Get-ScheduledTask -TaskName '${tf}' -ErrorAction SilentlyContinue | Enable-ScheduledTask -ErrorAction SilentlyContinue | Out-Null`
          );
        }
      } else {
        const idx = tf.lastIndexOf('\\');
        const tp = tf.slice(0, idx + 1);
        const tn = tf.slice(idx + 1);
        lines.push(`Enable-ScheduledTask -TaskPath '${tp}' -TaskName '${tn}' -ErrorAction SilentlyContinue | Out-Null`);
      }
    }
    if (def.startupRunNames && def.startupRunNames.length > 0) {
      lines.push(`$__en = [byte[]](0x02,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)`);
      for (const rn of def.startupRunNames) {
        lines.push(
          `Set-ItemProperty -Path 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run' -Name '${rn}' -Value $__en -ErrorAction SilentlyContinue`
        );
      }
    }
    if (def.uwpPaths && def.uwpPaths.length > 0) {
      for (const up of def.uwpPaths) {
        lines.push(
          `if (Test-Path '${up}') { Set-ItemProperty -Path '${up}' -Name 'State' -Value 2 -ErrorAction SilentlyContinue }`
        );
      }
    }
    return lines.join('\n');
  }

  if (item.kind === 'set_tuning') {
    const tid = String(item.payload.tuningId || '');
    if (tid === 'pcie_aspm') {
      return `powercfg /setacvalueindex SCHEME_CURRENT SUB_PCIEXPRESS ee12f906-d277-404b-b6da-e5fa1a576df5 1\npowercfg /setactive SCHEME_CURRENT`;
    }
    if (tid === 'usb_suspend') {
      return `powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 1\npowercfg /setactive SCHEME_CURRENT`;
    }
    if (tid === 'fast_startup') {
      return `Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value 1 -Type DWord -ErrorAction SilentlyContinue`;
    }
  }
  return '';
}

export async function executeActionPlan(actions: ActionItem[]): Promise<ExecuteResult> {
  if (!actions || actions.length === 0) {
    return { success: false, logs: [], error: '未选择任何待执行项' };
  }

  const snapshotId = makeSnapshotId();
  const snapDir = path.join(getSnapshotsDir(), snapshotId);
  fs.mkdirSync(snapDir, { recursive: true });

  const logs: string[] = [];
  const snapItems: SnapshotItemRecord[] = actions.map((a) => ({
    actionId: a.id,
    kind: a.kind,
    title: a.title,
    rollbackHint: a.rollbackNote,
    reversible: a.kind === 'seal_target' || a.kind === 'set_tuning',
    payload: a.payload
  }));

  // 1. Always write standalone rollback.ps1 and snapshot.json BEFORE changing system state
  const rollbackBlocks = snapItems.map(buildRollbackPsForItem).filter(Boolean);
  const rollbackScriptPath = path.join(snapDir, 'rollback.ps1');
  const rollbackScript = `\uFEFF[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n# RigGuard Auto-Generated Rollback Script (${snapshotId})\n${rollbackBlocks.join('\n\n')}\nWrite-Output "Rollback completed for ${snapshotId}."\n`;
  fs.writeFileSync(rollbackScriptPath, rollbackScript, 'utf8');

  const record: SnapshotRecord = {
    id: snapshotId,
    timestamp: new Date().toISOString(),
    summary: actions.map((a) => a.title).slice(0, 3).join(' · ') + (actions.length > 3 ? ` 等 ${actions.length} 项` : ''),
    items: snapItems,
    rollbackScriptPath
  };
  const snapJsonPath = path.join(snapDir, 'snapshot.json');
  fs.writeFileSync(snapJsonPath, JSON.stringify(record, null, 2), 'utf8');
  logs.push(`已生成回滚快照: ${snapJsonPath}`);

  // 2. Execute non-admin actions first (Zero UAC)
  const adminSnippets: string[] = [];
  const catalog = getCacheCatalog();

  for (const action of actions) {
    if (action.kind === 'clean_cache') {
      const cacheId = String(action.payload.cacheId || '');
      const entry = catalog.find((c) => c.id === cacheId);
      if (!entry) continue;
      if (!entry.requiresAdmin) {
        const res = cleanUserCacheById(cacheId);
        logs.push(`[安全清理] ${entry.name}: 删除 ${res.deletedFiles} 个文件，释放 ${res.freedMb} MB`);
      } else {
        adminSnippets.push(
          `Write-Output ">>> Cleaning admin cache: ${entry.name}"\nGet-ChildItem -LiteralPath '${entry.path.replace(/'/g, "''")}' -Recurse -File -Force -ErrorAction SilentlyContinue | Remove-Item -Force -ErrorAction SilentlyContinue`
        );
      }
    } else if (action.kind === 'kill_process') {
      const pname = String(action.payload.processName || '').replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5 ]/g, '');
      if (pname) {
        const r = await runPsReadOnly(`Stop-Process -Name '${pname}' -Force -ErrorAction SilentlyContinue; Write-Output "Stopped ${pname}"`);
        logs.push(`[进程治理] 已结束 ${pname} (${r.exitCode === 0 ? '成功' : '已尝试'})`);
      }
    } else if (action.kind === 'seal_target') {
      const targetKey = String(action.payload.targetKey || '');
      const snippet = buildSealTargetPs(targetKey);
      if (snippet) adminSnippets.push(snippet);
    } else if (action.kind === 'set_tuning') {
      const tid = String(action.payload.tuningId || '');
      const val = Number(action.payload.value ?? 0);
      if (tid === 'pcie_aspm') {
        adminSnippets.push(
          `Write-Output ">>> Setting PCIe ASPM AC = ${val}"\npowercfg /setacvalueindex SCHEME_CURRENT SUB_PCIEXPRESS ee12f906-d277-404b-b6da-e5fa1a576df5 ${val}\npowercfg /setactive SCHEME_CURRENT`
        );
      } else if (tid === 'usb_suspend') {
        adminSnippets.push(
          `Write-Output ">>> Setting USB Selective Suspend AC = ${val}"\npowercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 ${val}\npowercfg /setactive SCHEME_CURRENT`
        );
      } else if (tid === 'fast_startup') {
        adminSnippets.push(
          `Write-Output ">>> Setting FastStartup HiberbootEnabled = ${val}"\nSet-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value ${val} -Type DWord`
        );
      } else if (tid === 'x3d_balanced_lock') {
        adminSnippets.push(`powercfg /setactive 381b4222-f694-41f0-9685-ff5bb260df2e`);
      }
    }
  }

  // 3. Merge all admin actions into ONE single UAC elevation
  if (adminSnippets.length > 0) {
    const mergedAdminPs = adminSnippets.join('\n\n');
    const elev = await runPsElevated(mergedAdminPs, 'rigguard_exec');
    if (elev.uacCancelled) {
      return {
        success: false,
        snapshotId,
        snapshotPath: snapJsonPath,
        uacCancelled: true,
        logs,
        error: '已取消 Windows 管理员权限确认（UAC），系统级更改未执行。'
      };
    }
    logs.push(...elev.logOutput.split(/\r?\n/).filter((l) => l.startsWith('>>>') || l.includes('Error')));
    if (!elev.success) {
      return {
        success: false,
        snapshotId,
        snapshotPath: snapJsonPath,
        logs,
        error: `提权执行返回退出码 ${elev.exitCode}`
      };
    }
  }

  return {
    success: true,
    snapshotId,
    snapshotPath: snapJsonPath,
    logs
  };
}

export function listSnapshots(): SnapshotRecord[] {
  const dir = getSnapshotsDir();
  const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory());
  const out: SnapshotRecord[] = [];
  for (const e of entries) {
    const jsonPath = path.join(dir, e.name, 'snapshot.json');
    if (fs.existsSync(jsonPath)) {
      try {
        out.push(JSON.parse(fs.readFileSync(jsonPath, 'utf8')) as SnapshotRecord);
      } catch {
        // ignore corrupted snapshot
      }
    }
  }
  return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

export async function rollbackSnapshot(snapshotId: string, actionIds?: string[]): Promise<ExecuteResult> {
  const snapJsonPath = path.join(getSnapshotsDir(), snapshotId, 'snapshot.json');
  if (!fs.existsSync(snapJsonPath)) {
    return { success: false, logs: [], error: '找不到对应快照文件' };
  }
  const record = JSON.parse(fs.readFileSync(snapJsonPath, 'utf8')) as SnapshotRecord;
  const targetItems = record.items.filter(
    (it) => it.reversible && (!actionIds || actionIds.length === 0 || actionIds.includes(it.actionId))
  );
  if (targetItems.length === 0) {
    return { success: false, logs: [], error: '该快照中没有可回滚的系统配置项（临时文件删除无需回滚）' };
  }

  const psBlocks = targetItems.map(buildRollbackPsForItem).filter(Boolean);
  const elev = await runPsElevated(psBlocks.join('\n\n'), 'rigguard_rollback');
  if (elev.uacCancelled) {
    return { success: false, uacCancelled: true, logs: [], error: '已取消管理员权限确认，回滚未执行。' };
  }
  if (elev.success && (!actionIds || actionIds.length === 0)) {
    record.restored = true;
    fs.writeFileSync(snapJsonPath, JSON.stringify(record, null, 2), 'utf8');
  }
  return {
    success: elev.success,
    snapshotId,
    logs: targetItems.map((t) => `已回滚: ${t.title}`)
  };
}
