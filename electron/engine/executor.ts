import fs from 'fs';
import path from 'path';
import { getSnapshotsDir, SEALED_TARGET_DEFS, SealedTargetDef } from './config';
import { cleanUserCacheById } from './cleaner';
import { runPsElevated, runPsReadOnly } from './powershell';
import { getCacheCatalog, CacheCatalogEntry } from './scanner';
import { ActionItem, ExecuteResult, SnapshotItemRecord, SnapshotRecord } from './types';

const SNAPSHOT_ID_RE = /^\d{8}_\d{6}$/;

function makeSnapshotId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function psSingleQuote(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

function normalizeStartMode(mode: string): string | null {
  switch (mode.toLowerCase()) {
    case 'auto':
    case 'automatic':
      return 'Automatic';
    case 'manual':
      return 'Manual';
    case 'disabled':
      return 'Disabled';
    case 'boot':
      return 'Boot';
    case 'system':
      return 'System';
    default:
      return null;
  }
}

function hexToPsByteArray(hex: string): string | null {
  if (!/^([0-9a-fA-F]{2})+$/.test(hex)) return null;
  const bytes: string[] = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(`0x${hex.slice(i, i + 2)}`);
  return `[byte[]](${bytes.join(',')})`;
}

export const ADMIN_CLEAN_HELPER_PS = `$script:rgDeleted = 0
$script:rgFreed = 0L
function Invoke-RgCleanDir {
  param([string]$Dir, [datetime]$Cutoff, [bool]$IsRoot)
  $allEmpty = $true
  foreach ($it in @(Get-ChildItem -LiteralPath $Dir -Force -ErrorAction SilentlyContinue)) {
    if ($IsRoot -and $it.Name -match '(?i)gemini|antigravity|claude|codex|rigguard|iguard') { $allEmpty = $false; continue }
    try {
      if ($it.Attributes -band [System.IO.FileAttributes]::ReparsePoint) { $allEmpty = $false; continue }
      if ($it.PSIsContainer) {
        $childEmpty = Invoke-RgCleanDir -Dir $it.FullName -Cutoff $Cutoff -IsRoot $false
        if ($childEmpty) {
          if ($it.LastWriteTime -lt $Cutoff) { Remove-Item -LiteralPath $it.FullName -Force -Recurse -ErrorAction Stop }
          else { $allEmpty = $false }
        } else { $allEmpty = $false }
      } elseif ($it.LastWriteTime -lt $Cutoff) {
        $len = $it.Length
        Remove-Item -LiteralPath $it.FullName -Force -ErrorAction Stop
        $script:rgDeleted++
        $script:rgFreed += $len
      } else { $allEmpty = $false }
    } catch { $allEmpty = $false }
  }
  return $allEmpty
}`;

export function buildAdminCleanSnippet(entry: CacheCatalogEntry): string {
  return [
    `Write-Output ">>> Cleaning admin cache: ${entry.name}"`,
    `$script:rgDeleted = 0`,
    `$script:rgFreed = 0L`,
    `Invoke-RgCleanDir -Dir ${psSingleQuote(entry.path)} -Cutoff (Get-Date).AddMinutes(-10) -IsRoot $true | Out-Null`,
    `Write-Output ">>> Cleaned admin cache: ${entry.name}: $($script:rgDeleted) files, $([math]::Round($script:rgFreed / 1MB, 1)) MB"`
  ].join('\n');
}

interface RawPrevStateJson {
  services?: Record<string, { startMode?: string; running?: boolean }>;
  tasks?: Record<
    string,
    Array<{ path?: string; name?: string; disabled?: boolean }> | { path?: string; name?: string; disabled?: boolean }
  >;
  startupApproved?: Record<string, { exists?: boolean; hex?: string }>;
  uwp?: Record<string, { exists?: boolean; state?: number | null }>;
  tunings?: { pcie_aspm?: number; usb_suspend?: number; fast_startup?: number };
  powerSchemeGuid?: string;
}

export async function capturePrevStates(actions: ActionItem[]): Promise<Map<string, Record<string, unknown>>> {
  const result = new Map<string, Record<string, unknown>>();
  const sealActions = actions.filter((a) => a.kind === 'seal_target');
  const tuningActions = actions.filter((a) => a.kind === 'set_tuning');
  if (sealActions.length === 0 && tuningActions.length === 0) return result;

  const defs = sealActions
    .map((a) => SEALED_TARGET_DEFS.find((t) => t.key === String(a.payload.targetKey || '')))
    .filter((d): d is SealedTargetDef => Boolean(d));
  const svcNames = Array.from(new Set(defs.flatMap((d) => d.serviceNames)));
  const taskFilters = Array.from(new Set(defs.flatMap((d) => d.taskFilters)));
  const runNames = Array.from(new Set(defs.flatMap((d) => d.startupRunNames || [])));
  const uwpPaths = Array.from(new Set(defs.flatMap((d) => d.uwpPaths || [])));
  const tuningIds = new Set(tuningActions.map((a) => String(a.payload.tuningId || '')));

  const ps = `
$ErrorActionPreference = 'SilentlyContinue'
$out = @{
  services        = @{}
  tasks           = @{}
  startupApproved = @{}
  uwp             = @{}
  tunings         = @{ pcie_aspm = -1; usb_suspend = -1; fast_startup = -1 }
  powerSchemeGuid = ''
}

$svcWatch = @(${svcNames.map(psSingleQuote).join(', ')})
if ($svcWatch.Count -gt 0) {
  Get-CimInstance Win32_Service | Where-Object { $svcWatch -contains $_.Name } | ForEach-Object {
    $out.services[$_.Name] = @{ startMode = $_.StartMode; running = ($_.State -eq 'Running') }
  }
}

$taskWatch = @(${taskFilters.map(psSingleQuote).join(', ')})
if ($taskWatch.Count -gt 0) {
  $allTasks = @(Get-ScheduledTask -ErrorAction SilentlyContinue)
  foreach ($tf in $taskWatch) {
    $matched = @()
    if ($tf.Contains('*')) {
      if ($tf.StartsWith('\\')) {
        $prefix = $tf.Replace('*', '')
        $matched = @($allTasks | Where-Object { $_.TaskPath -like ($prefix + '*') })
      } else {
        $matched = @($allTasks | Where-Object { $_.TaskName -like $tf })
      }
    } else {
      $idx = $tf.LastIndexOf('\\')
      $tp = $tf.Substring(0, $idx + 1)
      $tn = $tf.Substring($idx + 1)
      $matched = @($allTasks | Where-Object { $_.TaskPath -eq $tp -and $_.TaskName -eq $tn })
    }
    $out.tasks[$tf] = @($matched | ForEach-Object { @{ path = $_.TaskPath; name = $_.TaskName; disabled = ($_.State -eq 'Disabled') } })
  }
}

$saKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
$runWatch = @(${runNames.map(psSingleQuote).join(', ')})
foreach ($rn in $runWatch) {
  $item = Get-ItemProperty -Path $saKey -Name $rn -ErrorAction SilentlyContinue
  $val = $null
  if ($null -ne $item) { $val = $item.PSObject.Properties[$rn].Value }
  if ($null -ne $val) {
    $hex = (($val | ForEach-Object { $_.ToString('X2') }) -join '')
    $out.startupApproved[$rn] = @{ exists = $true; hex = $hex }
  } else {
    $out.startupApproved[$rn] = @{ exists = $false }
  }
}

$uwpWatch = @(${uwpPaths.map(psSingleQuote).join(', ')})
foreach ($up in $uwpWatch) {
  if (Test-Path -LiteralPath $up) {
    $item = Get-ItemProperty -LiteralPath $up -Name 'State' -ErrorAction SilentlyContinue
    $stateVal = $null
    if ($null -ne $item) { $stateVal = $item.PSObject.Properties['State'].Value }
    $out.uwp[$up] = @{ exists = $true; state = if ($null -ne $stateVal) { [int]$stateVal } else { $null } }
  } else {
    $out.uwp[$up] = @{ exists = $false }
  }
}

function Parse-PowerIdx([string]$raw) {
  $m = [regex]::Match($raw, '0x([0-9a-fA-F]+)')
  if ($m.Success) { return [Convert]::ToInt32($m.Groups[1].Value, 16) }
  return -1
}
$needAspm = ${tuningIds.has('pcie_aspm') ? '$true' : '$false'}
$needUsb = ${tuningIds.has('usb_suspend') ? '$true' : '$false'}
$needHb = ${tuningIds.has('fast_startup') ? '$true' : '$false'}
if ($needAspm) {
  $aspmRaw = (powercfg /q SCHEME_CURRENT SUB_PCIEXPRESS ee12f906-d277-404b-b6da-e5fa1a576df5 | Select-String '当前交流|Current AC' | Select-Object -First 1 | Out-String)
  $out.tunings.pcie_aspm = Parse-PowerIdx $aspmRaw
}
if ($needUsb) {
  $usbRaw = (powercfg /q SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 | Select-String '当前交流|Current AC' | Select-Object -First 1 | Out-String)
  $out.tunings.usb_suspend = Parse-PowerIdx $usbRaw
}
if ($needHb) {
  $hb = (Get-ItemProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -ErrorAction SilentlyContinue).HiberbootEnabled
  if ($null -ne $hb) { $out.tunings.fast_startup = [int]$hb }
}
if (${tuningIds.has('x3d_balanced_lock') ? '$true' : '$false'}) {
  $schemeLine = (powercfg /getactivescheme | Out-String).Trim()
  $gm = [regex]::Match($schemeLine, '[0-9a-fA-F]{8}-[0-9a-fA-F-]{27}')
  if ($gm.Success) { $out.powerSchemeGuid = $gm.Value.ToLower() }
}

Write-Output '===PREV_BEGIN==='
$out | ConvertTo-Json -Depth 8 -Compress
Write-Output '===PREV_END==='
`;

  try {
    const res = await runPsReadOnly(ps, 20000);
    const match = res.stdout.match(/===PREV_BEGIN===\s*([\s\S]*?)\s*===PREV_END===/);
    if (!match) return result;
    const raw = JSON.parse(match[1]) as RawPrevStateJson;

    for (const action of sealActions) {
      const def = SEALED_TARGET_DEFS.find((t) => t.key === String(action.payload.targetKey || ''));
      if (!def) continue;
      const services: Record<string, unknown> = {};
      for (const sn of def.serviceNames) {
        const cap = raw.services?.[sn];
        if (cap) services[sn] = cap;
      }
      const tasks: Record<string, unknown> = {};
      for (const tf of def.taskFilters) {
        const list = raw.tasks?.[tf];
        tasks[tf] = Array.isArray(list) ? list : list ? [list] : [];
      }
      const startupApproved: Record<string, unknown> = {};
      for (const rn of def.startupRunNames || []) {
        const cap = raw.startupApproved?.[rn];
        if (cap) startupApproved[rn] = cap;
      }
      const uwp: Record<string, unknown> = {};
      for (const up of def.uwpPaths || []) {
        const cap = raw.uwp?.[up];
        if (cap) uwp[up] = cap;
      }
      result.set(action.id, { services, tasks, startupApproved, uwp });
    }

    for (const action of tuningActions) {
      const tid = String(action.payload.tuningId || '');
      if (tid === 'x3d_balanced_lock') {
        if (raw.powerSchemeGuid) result.set(action.id, { tuningId: tid, previousSchemeGuid: raw.powerSchemeGuid });
      } else if (tid === 'pcie_aspm' || tid === 'usb_suspend' || tid === 'fast_startup') {
        const val = raw.tunings?.[tid];
        if (typeof val === 'number') result.set(action.id, { tuningId: tid, previousValue: val });
      }
    }
  } catch {
    // capture failure falls back to default rollback behavior
  }
  return result;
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

export function buildRollbackPsForItem(item: SnapshotItemRecord): string {
  if (item.kind === 'seal_target') {
    const targetKey = String(item.payload.targetKey || '');
    const def = SEALED_TARGET_DEFS.find((t) => t.key === targetKey);
    if (!def) return '';
    const prev = (item.prevState || {}) as {
      services?: Record<string, { startMode?: string; running?: boolean }>;
      tasks?: Record<string, Array<{ path?: string; name?: string; disabled?: boolean }>>;
      startupApproved?: Record<string, { exists?: boolean; hex?: string }>;
      uwp?: Record<string, { exists?: boolean; state?: number | null }>;
    };
    const lines: string[] = [`Write-Output "<<< Rolling back target: ${def.label}"`];

    for (const sn of def.serviceNames) {
      const cap = prev.services?.[sn];
      const startMode = cap ? normalizeStartMode(String(cap.startMode || '')) : null;
      if (cap && startMode) {
        const startClause = cap.running ? `; Start-Service -Name '${sn}' -ErrorAction SilentlyContinue` : '';
        lines.push(
          `if (Get-Service -Name '${sn}' -ErrorAction SilentlyContinue) { Set-Service -Name '${sn}' -StartupType ${startMode} -ErrorAction SilentlyContinue${startClause} }`
        );
      } else {
        lines.push(
          `if (Get-Service -Name '${sn}' -ErrorAction SilentlyContinue) { Set-Service -Name '${sn}' -StartupType Automatic -ErrorAction SilentlyContinue; Start-Service -Name '${sn}' -ErrorAction SilentlyContinue }`
        );
      }
    }

    for (const tf of def.taskFilters) {
      const captured = prev.tasks?.[tf];
      if (Array.isArray(captured)) {
        for (const e of captured) {
          if (e.disabled || !e.name) continue;
          lines.push(
            `Enable-ScheduledTask -TaskPath ${psSingleQuote(String(e.path || '\\'))} -TaskName ${psSingleQuote(String(e.name))} -ErrorAction SilentlyContinue | Out-Null`
          );
        }
        continue;
      }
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
      const saKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
      lines.push(`$__en = [byte[]](0x02,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)`);
      for (const rn of def.startupRunNames) {
        const cap = prev.startupApproved?.[rn];
        if (cap && !cap.exists) {
          lines.push(`Remove-ItemProperty -Path '${saKey}' -Name '${rn}' -ErrorAction SilentlyContinue`);
          continue;
        }
        const restoredBytes = cap?.exists && cap.hex ? hexToPsByteArray(cap.hex) : null;
        lines.push(
          `Set-ItemProperty -Path '${saKey}' -Name '${rn}' -Value ${restoredBytes || '$__en'} -ErrorAction SilentlyContinue`
        );
      }
    }

    if (def.uwpPaths && def.uwpPaths.length > 0) {
      for (const up of def.uwpPaths) {
        const cap = prev.uwp?.[up];
        if (cap) {
          if (!cap.exists) continue;
          if (typeof cap.state === 'number') {
            lines.push(
              `if (Test-Path ${psSingleQuote(up)}) { Set-ItemProperty -Path ${psSingleQuote(up)} -Name 'State' -Value ${cap.state} -ErrorAction SilentlyContinue }`
            );
          } else {
            lines.push(
              `if (Test-Path ${psSingleQuote(up)}) { Remove-ItemProperty -Path ${psSingleQuote(up)} -Name 'State' -ErrorAction SilentlyContinue }`
            );
          }
        } else {
          lines.push(
            `if (Test-Path '${up}') { Set-ItemProperty -Path '${up}' -Name 'State' -Value 2 -ErrorAction SilentlyContinue }`
          );
        }
      }
    }
    return lines.join('\n');
  }

  if (item.kind === 'set_tuning') {
    const tid = String(item.payload.tuningId || '');
    const rawPrev = item.prevState?.previousValue;
    const prevValue = typeof rawPrev === 'number' ? rawPrev : undefined;
    if (tid === 'pcie_aspm') {
      const v = prevValue !== undefined && prevValue >= 0 && prevValue <= 2 ? prevValue : 1;
      return `powercfg /setacvalueindex SCHEME_CURRENT SUB_PCIEXPRESS ee12f906-d277-404b-b6da-e5fa1a576df5 ${v}\npowercfg /setactive SCHEME_CURRENT`;
    }
    if (tid === 'usb_suspend') {
      const v = prevValue === 0 || prevValue === 1 ? prevValue : 1;
      return `powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 ${v}\npowercfg /setactive SCHEME_CURRENT`;
    }
    if (tid === 'fast_startup') {
      const v = prevValue === 0 || prevValue === 1 ? prevValue : 1;
      return `Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value ${v} -Type DWord -ErrorAction SilentlyContinue`;
    }
    if (tid === 'x3d_balanced_lock') {
      const prevGuid = String(item.prevState?.previousSchemeGuid || '');
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(prevGuid)) {
        return `powercfg /setactive ${prevGuid}`;
      }
    }
  }
  return '';
}

export async function executeActionPlan(actions: ActionItem[]): Promise<ExecuteResult> {
  if (!actions || actions.length === 0) {
    return { success: false, logs: [], error: '未选择任何待执行项' };
  }

  const prevStates = await capturePrevStates(actions);

  const snapshotId = makeSnapshotId();
  const snapDir = path.join(getSnapshotsDir(), snapshotId);
  fs.mkdirSync(snapDir, { recursive: true });

  const logs: string[] = [];
  const snapItems: SnapshotItemRecord[] = actions.map((a) => {
    const item: SnapshotItemRecord = {
      actionId: a.id,
      kind: a.kind,
      title: a.title,
      rollbackHint: a.rollbackNote,
      reversible: a.kind === 'seal_target' || a.kind === 'set_tuning',
      prevState: prevStates.get(a.id),
      payload: a.payload
    };
    if (item.reversible && !buildRollbackPsForItem(item)) {
      item.reversible = false;
    }
    return item;
  });

  // 1. Always write standalone rollback.ps1 and snapshot.json BEFORE changing system state
  const rollbackBlocks = snapItems.map(buildRollbackPsForItem).filter(Boolean);
  const rollbackScriptPath = path.join(snapDir, 'rollback.ps1');
  const rollbackScript = `\uFEFF[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n# iGuard Auto-Generated Rollback Script (${snapshotId})\n${rollbackBlocks.join('\n\n')}\nWrite-Output "Rollback completed for ${snapshotId}."\n`;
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
  const adminCleanSnippets: string[] = [];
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
        adminCleanSnippets.push(buildAdminCleanSnippet(entry));
      }
    } else if (action.kind === 'kill_process') {
      const pname = String(action.payload.processName || '').replace(/[^a-zA-Z0-9._\-\u4e00-\u9fa5 ]/g, '');
      if (pname) {
        const killRes = await runPsReadOnly(`$ErrorActionPreference = 'Stop'
try {
  $targets = @(Get-Process -Name '${pname}' -ErrorAction SilentlyContinue)
  if ($targets.Count -eq 0) { Write-Output 'RG_KILL=not_found'; exit 0 }
  $targets | Stop-Process -Force -ErrorAction Stop
  Write-Output 'RG_KILL=stopped'
} catch {
  Write-Output ('RG_KILL=failed: ' + $_.Exception.Message)
  exit 1
}`);
        const km = killRes.stdout.match(/RG_KILL=(\w+)(?::\s*(.*))?/);
        if (km && km[1] === 'stopped') {
          logs.push(`[进程治理] 已结束 ${pname}`);
        } else if (km && km[1] === 'not_found') {
          logs.push(`[进程治理] ${pname} 当前未在运行，无需结束`);
        } else {
          logs.push(`[进程治理] 结束 ${pname} 失败${km?.[2]?.trim() ? `：${km[2].trim()}` : ''}`);
        }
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
  if (adminCleanSnippets.length > 0 || adminSnippets.length > 0) {
    const mergedAdminPs = [
      adminCleanSnippets.length > 0 ? ADMIN_CLEAN_HELPER_PS : '',
      ...adminCleanSnippets,
      ...adminSnippets
    ]
      .filter(Boolean)
      .join('\n\n');
    const elev = await runPsElevated(mergedAdminPs, 'iguard_exec');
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
  if (typeof snapshotId !== 'string' || !SNAPSHOT_ID_RE.test(snapshotId)) {
    return { success: false, logs: [], error: '无效的备份编号' };
  }
  const snapJsonPath = path.join(getSnapshotsDir(), snapshotId, 'snapshot.json');
  if (!fs.existsSync(snapJsonPath)) {
    return { success: false, logs: [], error: '找不到对应的备份文件' };
  }
  const record = JSON.parse(fs.readFileSync(snapJsonPath, 'utf8')) as SnapshotRecord;
  const targetItems = record.items.filter(
    (it) => it.reversible && (!actionIds || actionIds.length === 0 || actionIds.includes(it.actionId))
  );
  if (targetItems.length === 0) {
    return { success: false, logs: [], error: '这次备份里没有可以撤销的系统设置（已清理的临时文件无法撤销）' };
  }

  const psBlocks = targetItems.map(buildRollbackPsForItem).filter(Boolean);
  const elev = await runPsElevated(psBlocks.join('\n\n'), 'iguard_rollback');
  if (elev.uacCancelled) {
    return { success: false, uacCancelled: true, logs: [], error: '已取消管理员确认，没有撤销。' };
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
