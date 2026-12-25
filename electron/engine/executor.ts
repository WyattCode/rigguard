import fs from 'fs';
import path from 'path';
import { findTarget, getSnapshotsDir, isProtectedProgram, saveCustomTarget, setBlocked, SealedTargetDef, StartupRef, setKept } from './config';
import { approvedKey, startupRef, STORE_ROOT } from './inventory';
import { cleanJunk, defaultJunk, recordClean } from './junk';
import { psq, runPsElevated, runPsReadOnly } from './powershell';
import { startupEntriesOf } from './sameSoftware';
import { ActionItem, BackgroundApp, ExecStep, ExecuteResult, SnapshotItemRecord, SnapshotRecord, StartupItem } from './types';

const SNAPSHOT_ID_RE = /^\d{8}_\d{6}$/;

function makeSnapshotId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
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
    .map((a) => findTarget(String(a.payload.targetKey || '')))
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

$svcWatch = @(${svcNames.map(psq).join(', ')})
if ($svcWatch.Count -gt 0) {
  Get-CimInstance Win32_Service | Where-Object { $svcWatch -contains $_.Name } | ForEach-Object {
    $out.services[$_.Name] = @{ startMode = $_.StartMode; running = ($_.State -eq 'Running') }
  }
}

$taskWatch = @(${taskFilters.map(psq).join(', ')})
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
$runWatch = @(${runNames.map(psq).join(', ')})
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

$uwpWatch = @(${uwpPaths.map(psq).join(', ')})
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
      const def = findTarget(String(action.payload.targetKey || ''));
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

const APPROVED_OFF = '[byte[]](0x03,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)';
const APPROVED_ON = '[byte[]](0x02,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)';

/** Writes (or, with null, removes) a StartupApproved value - the same switch Task Manager flips. */
function approvedPs(ref: StartupRef, bytes: string | null): string {
  const key = psq(approvedKey(ref));
  if (!bytes) return `Remove-ItemProperty -LiteralPath ${key} -Name ${psq(ref.name)} -ErrorAction SilentlyContinue`;
  return `if (-not (Test-Path -LiteralPath ${key})) { New-Item -Path ${key} -Force | Out-Null }\nSet-ItemProperty -LiteralPath ${key} -Name ${psq(ref.name)} -Value (${bytes}) -Type Binary`;
}

/** StartupTaskState: 2 is enabled, 1 is "disabled by the user", which Task Manager and Settings both show. */
function storePs(item: StartupItem, state: number): string {
  return `Set-ItemProperty -LiteralPath ${psq(`${STORE_ROOT}\\${item.name}`)} -Name 'State' -Value ${Math.trunc(state)} -Type DWord -ErrorAction Stop`;
}

function splitTask(full: string): { dir: string; name: string } {
  const idx = full.lastIndexOf('\\');
  return { dir: full.slice(0, idx + 1), name: full.slice(idx + 1) };
}

function buildSealTargetPs(targetKey: string): string {
  const def = findTarget(targetKey);
  if (!def) return '';
  const lines: string[] = [`Write-Output ${psq(`>>> Sealing target: ${def.label}`)}`];
  const forEachTask = 'ForEach-Object { Stop-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction SilentlyContinue; Disable-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction SilentlyContinue | Out-Null }';

  for (const tf of def.taskFilters) {
    if (tf.includes('*') && tf.startsWith('\\')) {
      lines.push(`Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -like ${psq(tf)} } | ${forEachTask}`);
    } else if (tf.includes('*') || !tf.includes('\\')) {
      lines.push(`Get-ScheduledTask -TaskName ${psq(tf)} -ErrorAction SilentlyContinue | ${forEachTask}`);
    } else {
      const t = splitTask(tf);
      lines.push(`Get-ScheduledTask -TaskPath ${psq(t.dir)} -TaskName ${psq(t.name)} -ErrorAction SilentlyContinue | ${forEachTask}`);
    }
  }

  for (const sn of def.serviceNames) {
    lines.push(
      `if (Get-Service -Name ${psq(sn)} -ErrorAction SilentlyContinue) { Set-Service -Name ${psq(sn)} -StartupType ${def.serviceMode} -ErrorAction SilentlyContinue; Stop-Service -Name ${psq(sn)} -Force -ErrorAction SilentlyContinue }`
    );
  }

  for (const rn of def.startupRunNames || []) lines.push(approvedPs({ hive: 'HKCU', sub: 'Run', name: rn }, APPROVED_OFF));
  for (const ref of def.startupRefs || []) lines.push(approvedPs(ref, APPROVED_OFF));

  for (const up of def.uwpPaths || []) {
    lines.push(`if (Test-Path ${psq(up)}) { Set-ItemProperty -Path ${psq(up)} -Name 'State' -Value 1 -ErrorAction SilentlyContinue }`);
  }

  if (def.folder) {
    lines.push(
      `Get-Process | Where-Object { $_.Path -and $_.Path.StartsWith(${psq(def.folder + '\\')}, [StringComparison]::OrdinalIgnoreCase) } | Stop-Process -Force -ErrorAction SilentlyContinue`
    );
  } else if (def.processNames.length > 0) {
    lines.push(`Stop-Process -Name ${def.processNames.map(psq).join(',')} -Force -ErrorAction SilentlyContinue`);
  }

  return lines.join('\n');
}

/** Turns one startup entry on or off. */
function buildStartupPs(item: StartupItem, enable: boolean): string {
  const ref = startupRef(item);
  if (ref) return approvedPs(ref, enable ? APPROVED_ON : APPROVED_OFF);
  if (item.source === 'store') return storePs(item, enable ? 2 : 1);
  if (item.source === 'task') {
    const t = splitTask(item.name);
    return `${enable ? 'Enable' : 'Disable'}-ScheduledTask -TaskPath ${psq(t.dir)} -TaskName ${psq(t.name)} -ErrorAction Stop | Out-Null`;
  }
  return `Set-Service -Name ${psq(item.name)} -StartupType ${enable ? 'Automatic' : 'Manual'} -ErrorAction Stop`;
}

export function buildRollbackPsForItem(item: SnapshotItemRecord): string {
  if (item.kind === 'set_startup') {
    const prev = item.prevState as { item?: StartupItem } | undefined;
    const before = prev?.item;
    if (!before) return '';
    const ref = startupRef(before);
    if (ref) {
      const bytes = before.approvedHex ? hexToPsByteArray(before.approvedHex) : null;
      return approvedPs(ref, bytes);
    }
    if (before.source === 'store') return before.storeState === undefined ? '' : storePs(before, before.storeState);
    return buildStartupPs(before, before.enabled);
  }

  if (item.kind === 'seal_target') {
    const targetKey = String(item.payload.targetKey || '');
    const def = findTarget(targetKey);
    if (!def) return '';
    const prev = (item.prevState || {}) as {
      services?: Record<string, { startMode?: string; running?: boolean }>;
      tasks?: Record<string, Array<{ path?: string; name?: string; disabled?: boolean }>>;
      startupApproved?: Record<string, { exists?: boolean; hex?: string }>;
      uwp?: Record<string, { exists?: boolean; state?: number | null }>;
    };
    const lines: string[] = [`Write-Output ${psq(`<<< Rolling back target: ${def.label}`)}`];
    for (const ref of def.startupRefs || []) {
      const prevHex = (def.startupPrevHex || {})[ref.name];
      lines.push(approvedPs(ref, prevHex ? hexToPsByteArray(prevHex) : null));
    }

    for (const sn of def.serviceNames) {
      const cap = prev.services?.[sn];
      const startMode = cap ? normalizeStartMode(String(cap.startMode || '')) : null;
      if (cap && startMode) {
        const startClause = cap.running ? `; Start-Service -Name ${psq(sn)} -ErrorAction SilentlyContinue` : '';
        lines.push(
          `if (Get-Service -Name ${psq(sn)} -ErrorAction SilentlyContinue) { Set-Service -Name ${psq(sn)} -StartupType ${startMode} -ErrorAction SilentlyContinue${startClause} }`
        );
      } else {
        lines.push(
          `if (Get-Service -Name ${psq(sn)} -ErrorAction SilentlyContinue) { Set-Service -Name ${psq(sn)} -StartupType Automatic -ErrorAction SilentlyContinue; Start-Service -Name ${psq(sn)} -ErrorAction SilentlyContinue }`
        );
      }
    }

    for (const tf of def.taskFilters) {
      const captured = prev.tasks?.[tf];
      if (Array.isArray(captured)) {
        for (const e of captured) {
          if (e.disabled || !e.name) continue;
          lines.push(
            `Enable-ScheduledTask -TaskPath ${psq(String(e.path || '\\'))} -TaskName ${psq(String(e.name))} -ErrorAction SilentlyContinue | Out-Null`
          );
        }
        continue;
      }
      if (tf.includes('*')) {
        if (tf.startsWith('\\')) {
          const prefix = tf.replace('*', '');
          lines.push(
            `Get-ScheduledTask -ErrorAction SilentlyContinue | Where-Object { $_.TaskPath -like ${psq(prefix + '*')} } | Enable-ScheduledTask -ErrorAction SilentlyContinue | Out-Null`
          );
        } else {
          lines.push(
            `Get-ScheduledTask -TaskName ${psq(tf)} -ErrorAction SilentlyContinue | Enable-ScheduledTask -ErrorAction SilentlyContinue | Out-Null`
          );
        }
      } else {
        const idx = tf.lastIndexOf('\\');
        const tp = tf.slice(0, idx + 1);
        const tn = tf.slice(idx + 1);
        lines.push(`Enable-ScheduledTask -TaskPath ${psq(tp)} -TaskName ${psq(tn)} -ErrorAction SilentlyContinue | Out-Null`);
      }
    }

    if (def.startupRunNames && def.startupRunNames.length > 0) {
      const saKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run';
      lines.push(`$__en = [byte[]](0x02,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)`);
      for (const rn of def.startupRunNames) {
        const cap = prev.startupApproved?.[rn];
        if (cap && !cap.exists) {
          lines.push(`Remove-ItemProperty -Path '${saKey}' -Name ${psq(rn)} -ErrorAction SilentlyContinue`);
          continue;
        }
        const restoredBytes = cap?.exists && cap.hex ? hexToPsByteArray(cap.hex) : null;
        lines.push(
          `Set-ItemProperty -Path '${saKey}' -Name ${psq(rn)} -Value ${restoredBytes || '$__en'} -ErrorAction SilentlyContinue`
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
              `if (Test-Path ${psq(up)}) { Set-ItemProperty -Path ${psq(up)} -Name 'State' -Value ${cap.state} -ErrorAction SilentlyContinue }`
            );
          } else {
            lines.push(
              `if (Test-Path ${psq(up)}) { Remove-ItemProperty -Path ${psq(up)} -Name 'State' -ErrorAction SilentlyContinue }`
            );
          }
        } else {
          lines.push(
            `if (Test-Path ${psq(up)}) { Set-ItemProperty -Path ${psq(up)} -Name 'State' -Value 2 -ErrorAction SilentlyContinue }`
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

/** What the last scan saw. Actions name things by id only; the details are looked up here. */
export interface ExecuteContext {
  apps: BackgroundApp[];
  startup: StartupItem[];
  /** Built-in programs as last checked. */
  sealed?: { key: string; memMb: number }[];
}

/** Saves a definition for a discovered program so it can be blocked, watched and restored. */
function defineAppTarget(app: BackgroundApp, startup: StartupItem[]): void {
  const items = app.startupIds.map((id) => startup.find((s) => s.id === id)).filter((s): s is StartupItem => Boolean(s));
  const startupRefs = items.map(startupRef).filter((r): r is StartupRef => Boolean(r));
  const startupPrevHex: Record<string, string> = {};
  for (const it of items) if (it.approvedHex) startupPrevHex[it.name] = it.approvedHex;
  const def: SealedTargetDef = {
    key: app.key,
    label: app.label,
    category: '扫描发现',
    processNames: app.processNames,
    serviceNames: app.serviceNames,
    serviceMode: 'Manual',
    taskFilters: app.taskNames,
    folder: app.folder,
    startupRefs,
    startupPrevHex,
    sideEffect: `结束 ${app.label} 的后台进程，关掉它的开机启动、服务和计划任务；软件不卸载。`,
    rollbackHint: '可在「更改记录」恢复。'
  };
  saveCustomTarget(def);
}

export async function executeActionPlan(
  requested: ActionItem[],
  ctx: ExecuteContext,
  onStep: (step: ExecStep) => void = () => {}
): Promise<ExecuteResult> {
  if (!requested || requested.length === 0) {
    return { success: false, logs: [], error: '还没有选任何项目' };
  }

  const startupItems = new Map<string, StartupItem>();
  const sealedBefore = new Map<string, { mb: number; startup: StartupItem[] }>();
  const actions = requested.filter((a) => {
    if (a.kind === 'set_startup') {
      const item = ctx.startup.find((s) => s.id === String(a.payload.startupId || ''));
      // A protected program may be put back when something else switched it off, never switched off.
      if (!item || (item.locked && a.payload.enable !== true)) return false;
      startupItems.set(a.id, item);
    }
    if (a.kind === 'seal_target') {
      const key = String(a.payload.targetKey || '');
      const app = ctx.apps.find((x) => x.key === key);
      if (app) defineAppTarget(app, ctx.startup);
      const def = findTarget(key);
      if (!def) return false;
      // What it holds and starts now, to compare with after the next sign-in.
      const own = new Set(startupEntriesOf(def, ctx.startup).map((e) => e.id));
      const folder = def.folder?.toLowerCase();
      sealedBefore.set(a.id, {
        mb: app?.memMb ?? ctx.sealed?.find((t) => t.key === key)?.memMb ?? 0,
        startup: ctx.startup.filter((s) => s.enabled && s.source !== 'service' && (own.has(s.id) || (Boolean(folder) && s.programKey === folder)))
      });
      return true;
    }
    return true;
  });
  if (actions.length === 0) {
    return { success: false, logs: [], error: '所选项目已经变化，请重新体检后再试' };
  }

  onStep('backup');
  const prevStates = await capturePrevStates(actions);
  for (const [id, item] of startupItems) prevStates.set(id, { item });
  for (const [id, before] of sealedBefore) prevStates.set(id, { ...prevStates.get(id), before });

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
      reversible: a.kind === 'seal_target' || a.kind === 'set_tuning' || a.kind === 'set_startup',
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
  logs.push(`已备份: ${snapJsonPath}`);

  onStep('user');
  // 2. Execute non-admin actions first (Zero UAC)
  const adminSnippets: string[] = [];
  const userSnippets: string[] = [];
  const sealedKeys: string[] = [];

  for (const action of actions) {
    if (action.kind === 'clean_cache') {
      // Only the leftovers that need no permission are ever queued here.
      const rule = defaultJunk().find((r) => r.id === String(action.payload.cacheId || ''));
      if (!rule) continue;
      const res = await cleanJunk([rule.id]);
      recordClean(res.freedMb);
      logs.push(`[清理] ${rule.name}: 删除 ${res.deletedFiles} 个文件，释放 ${res.freedMb} MB`);
    } else if (action.kind === 'kill_process') {
      // The name is quoted and wildcard-escaped, never rewritten: stripping characters would turn
      // "notepad++" into "notepad" and end a different program.
      const pname = String(action.payload.processName || '');
      if (isProtectedProgram(pname)) {
        logs.push(`>>> Error ${pname} 是受保护的程序，没有结束它`);
      } else if (pname) {
        const killRes = await runPsReadOnly(`$ErrorActionPreference = 'Stop'
try {
  $targets = @(Get-Process -Name ([WildcardPattern]::Escape(${psq(pname)})) -ErrorAction SilentlyContinue)
  if ($targets.Count -eq 0) { Write-Output 'RG_KILL=not_found'; exit 0 }
  $targets | Stop-Process -Force -ErrorAction Stop
  Write-Output 'RG_KILL=stopped'
} catch {
  Write-Output ('RG_KILL=failed: ' + $_.Exception.Message)
  exit 1
}`);
        const km = killRes.stdout.match(/RG_KILL=(\w+)(?::\s*(.*))?/);
        if (km && km[1] === 'stopped') {
          logs.push(`[进程] 已结束 ${pname}`);
        } else if (km && km[1] === 'not_found') {
          logs.push(`[进程] ${pname} 当前未在运行，无需结束`);
        } else {
          logs.push(`>>> Error 结束 ${pname} 失败${km?.[2]?.trim() ? `：${km[2].trim()}` : ''}`);
        }
      }
    } else if (action.kind === 'seal_target') {
      const targetKey = String(action.payload.targetKey || '');
      const snippet = buildSealTargetPs(targetKey);
      if (snippet) {
        adminSnippets.push(snippet);
        sealedKeys.push(targetKey);
      }
    } else if (action.kind === 'set_startup') {
      const item = startupItems.get(action.id)!;
      const enable = action.payload.enable === true;
      // One try per entry so a single refusal does not stop the others.
      const block = `try {\n$ErrorActionPreference = 'Stop'\n${buildStartupPs(item, enable)}\nWrite-Output ${psq(`>>> ${enable ? '开启' : '关闭'}开机启动: ${item.label}`)}\n} catch { Write-Output (${psq(`>>> Error 开机启动项 ${item.label}: `)} + $_.Exception.Message) } finally { $ErrorActionPreference = 'Continue' }`;
      (item.requiresAdmin ? adminSnippets : userSnippets).push(block);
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

  if (userSnippets.length > 0) {
    const res = await runPsReadOnly(userSnippets.join('\n'), 30000);
    logs.push(...res.stdout.split(/\r?\n/).filter((l) => l.startsWith('>>>')));
  }

  // 3. Merge all admin actions into ONE single UAC elevation
  if (adminSnippets.length > 0) {
    const mergedAdminPs = adminSnippets.join('\n\n');
    onStep('admin');
    const elev = await runPsElevated(mergedAdminPs, 'iguard_exec', () => onStep('approved'));
    if (elev.uacCancelled) {
      // The backup must not claim changes that were never made: keep only what ran without the prompt.
      const ran = new Set(actions.filter((a) => !a.requiresAdmin).map((a) => a.id));
      const kept = record.items.filter((i) => ran.has(i.actionId));
      if (kept.length === 0) {
        fs.rmSync(snapDir, { recursive: true, force: true });
      } else {
        record.items = kept;
        record.summary = kept.map((i) => i.title).slice(0, 3).join(' · ') + (kept.length > 3 ? ` 等 ${kept.length} 项` : '');
        fs.writeFileSync(snapJsonPath, JSON.stringify(record, null, 2), 'utf8');
      }
      return {
        success: false,
        snapshotId: kept.length > 0 ? snapshotId : undefined,
        snapshotPath: kept.length > 0 ? snapJsonPath : undefined,
        uacCancelled: true,
        logs,
        error: '已取消 Windows 管理员权限确认（UAC），需要管理员权限的改动没有做。'
      };
    }
    logs.push(...elev.logOutput.split(/\r?\n/).filter((l) => l.startsWith('>>>') || l.includes('Error')));
    if (!elev.success) {
      return {
        success: false,
        snapshotId,
        snapshotPath: snapJsonPath,
        logs,
        error: `需要管理员权限的部分出错，代码 ${elev.exitCode}`
      };
    }
  }

  onStep('done');
  for (const key of sealedKeys) setBlocked(key, true);
  try {
    fs.writeFileSync(snapJsonPath, JSON.stringify({ ...record, logs }, null, 2), 'utf8');
  } catch {
    // The log is only for looking into problems; the backup itself is already on disk.
  }

  const failed = logs.filter((l) => l.startsWith('>>> Error'));
  return {
    success: failed.length === 0,
    snapshotId,
    snapshotPath: snapJsonPath,
    logs,
    error: failed.length > 0 ? failed.map((l) => l.replace('>>> Error ', '')).join('；') : undefined
  };
}

/** Notes which changes of a backup did not take, after the computer has been checked again. */
export function markFailed(snapshotId: string, actionIds: string[]): void {
  if (!/^[\w-]+$/.test(snapshotId)) return;
  const file = path.join(getSnapshotsDir(), snapshotId, 'snapshot.json');
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8')) as SnapshotRecord;
    for (const item of record.items) if (actionIds.includes(item.actionId)) item.failed = true;
    fs.writeFileSync(file, JSON.stringify(record, null, 2), 'utf8');
  } catch {
    // Without the file there is nothing to correct.
  }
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

/** The names the home page knows a restored program by. */
function restoredKeys(it: SnapshotItemRecord): string[] {
  if (it.kind === 'seal_target') {
    const key = String(it.payload.targetKey || '');
    const folder = findTarget(key)?.folder;
    return [`builtin:${key}`, ...(folder ? [folder.toLowerCase()] : [])];
  }
  const item = it.kind === 'set_startup' ? (it.prevState as { item?: StartupItem } | undefined)?.item : undefined;
  return item?.enabled ? [item.programKey || item.id.toLowerCase()] : [];
}

interface Undo {
  path: string;
  record: SnapshotRecord;
  items: SnapshotItemRecord[];
}

/** The changes of one backup that can still be undone, or why there are none. */
function loadUndo(snapshotId: string, actionIds?: string[]): Undo | string {
  if (typeof snapshotId !== 'string' || !SNAPSHOT_ID_RE.test(snapshotId)) return '无效的备份编号';
  const snapJsonPath = path.join(getSnapshotsDir(), snapshotId, 'snapshot.json');
  if (!fs.existsSync(snapJsonPath)) return '找不到对应的备份文件';
  const record = JSON.parse(fs.readFileSync(snapJsonPath, 'utf8')) as SnapshotRecord;
  const items = record.items.filter(
    (it) => it.reversible && !it.restored && !record.restored && (!actionIds || actionIds.length === 0 || actionIds.includes(it.actionId))
  );
  if (items.length === 0) return '这次备份里没有可以撤销的系统设置（已清理的临时文件无法撤销）';
  return { path: snapJsonPath, record, items };
}

/**
 * Undoes everything given under one administrator prompt at most. What needs no administrator is
 * put back first and recorded as such, even when the prompt is then declined.
 */
async function undo(undos: Undo[]): Promise<ExecuteResult> {
  // Newest first, so where two backups touched the same setting the oldest state is what remains.
  const ordered = [...undos].sort((a, b) => b.record.timestamp.localeCompare(a.record.timestamp));
  const targetItems = ordered.flatMap((u) => u.items);

  // Per-user startup switches are restored without elevation; everything else shares one prompt.
  const isUserLevel = (it: SnapshotItemRecord) => it.kind === 'set_startup' && !(it.prevState as { item?: StartupItem } | undefined)?.item?.requiresAdmin;
  const userBlocks = targetItems.filter(isUserLevel).map(buildRollbackPsForItem).filter(Boolean);
  const adminBlocks = targetItems.filter((it) => !isUserLevel(it)).map(buildRollbackPsForItem).filter(Boolean);
  let userOk = true;
  if (userBlocks.length > 0) userOk = (await runPsReadOnly(["$ErrorActionPreference = 'Stop'", ...userBlocks].join('\n'), 30000)).exitCode === 0;
  const elev = adminBlocks.length > 0
    ? await runPsElevated(adminBlocks.join('\n\n'), 'iguard_rollback')
    : { success: true, uacCancelled: false };
  const adminOk = !elev.uacCancelled && elev.success;
  const done = targetItems.filter((it) => (isUserLevel(it) ? userOk : adminOk));
  if (done.length > 0) {
    const isDone = new Set(done);
    for (const it of done) if (it.kind === 'seal_target') setBlocked(String(it.payload.targetKey || ''), false);
    for (const u of ordered) {
      if (!u.items.some((it) => isDone.has(it))) continue;
      for (const it of u.items) if (isDone.has(it)) it.restored = true;
      if (u.record.items.every((it) => !it.reversible || it.restored)) u.record.restored = true;
      fs.writeFileSync(u.path, JSON.stringify(u.record, null, 2), 'utf8');
    }
    // What the user switched back on is theirs to keep: the next check lists it without ticking it.
    setKept(done.flatMap(restoredKeys), true);
  }
  const some = done.length > 0 && done.length < targetItems.length;
  if (elev.uacCancelled) {
    return { success: false, uacCancelled: true, logs: done.map((t) => `已撤销: ${t.title}`), error: some ? '已取消管理员确认，需要管理员权限的项目没有撤销，其余已撤销。' : '已取消管理员确认，没有撤销。' };
  }
  return {
    success: done.length === targetItems.length,
    logs: done.map((t) => `已撤销: ${t.title}`)
  };
}

export async function rollbackSnapshot(snapshotId: string, actionIds?: string[]): Promise<ExecuteResult> {
  const one = loadUndo(snapshotId, actionIds);
  if (typeof one === 'string') return { success: false, logs: [], error: one };
  return { ...(await undo([one])), snapshotId };
}

/** Several backups at once, for putting everything back before iGuard is removed. */
export async function rollbackMany(refs: { snapshotId: string; actionIds: string[] }[]): Promise<ExecuteResult> {
  const byId = new Map<string, string[]>();
  for (const r of refs) byId.set(r.snapshotId, [...(byId.get(r.snapshotId) ?? []), ...r.actionIds]);
  const undos = [...byId].map(([id, ids]) => loadUndo(id, ids)).filter((u): u is Undo => typeof u !== 'string');
  if (undos.length === 0) return { success: true, logs: [] };
  return undo(undos);
}
