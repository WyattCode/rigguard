import fs from 'fs';
import path from 'path';
import os from 'os';
import { randomUUID } from 'crypto';
import { BALANCED_PLAN_GUID, cleanTarget, getSnapshotsDir, isProtectedProgram, saveCustomTarget, setBlocked, SEALED_TARGET_DEFS, SealedTargetDef, PROTECTED_PROGRAM_PATTERN, StartupRef, setKept } from './config';
import { approvedKey, discoverApps, runInventory, startupRef, STORE_ROOT } from './inventory';
import { ADMIN_FAILURE_BASE, OPTIONAL_PROPERTY_PROBE, psq, runPsElevated, runPsReadOnly } from './powershell';
import { startupEntriesOf } from './sameSoftware';
import { ActionItem, BackgroundApp, ExecStep, ExecuteResult, SnapshotItemRecord, SnapshotRecord, StartupItem, SystemScanReport } from './types';
import { pathHasLink, writeFileAtomic } from './pathSafety';
import { killActionId } from './processIdentity';
import { mergedRollbackConfig, reconcileRollbackJournal, removeRollbackJournal, writeRollbackJournal, type RollbackJournal } from './rollbackJournal';

const SNAPSHOT_ID_RE = /^\d{8}_\d{6}(?:_\d+)?$/;
const snapshotsPath = () => path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'iSweep', 'snapshots');
export function isSnapshotId(value: unknown): value is string { return typeof value === 'string' && SNAPSHOT_ID_RE.test(value); }
const hasTaskWildcard = (filter: string) => /[*?]/.test(filter);
/** Snapshots written by older versions may spell a name with different case. */
function lookup<T>(record: Record<string, T> | undefined, key: string): T | undefined {
  if (!record || typeof record !== 'object' || Array.isArray(record)) return undefined;
  if (Object.prototype.hasOwnProperty.call(record, key)) return record[key];
  const lower = key.toLowerCase();
  const found = Object.keys(record).find((k) => k.toLowerCase() === lower);
  return found === undefined ? undefined : record[found];
}

type TargetMap = ReadonlyMap<string, SealedTargetDef>;
const builtInTarget = (key: string) => SEALED_TARGET_DEFS.find((target) => target.key === key);

function makeSnapshotId(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function normalizeStartMode(mode: unknown): string | null {
  if (typeof mode !== 'string') return null;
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

function startupRefKey(ref: StartupRef): string {
  return `${ref.hive}:${ref.sub}:${ref.name}`;
}

function hexToPsByteArray(hex: string): string | null {
  if (!/^([0-9a-fA-F]{2})+$/.test(hex)) return null;
  const bytes: string[] = [];
  for (let i = 0; i < hex.length; i += 2) bytes.push(`0x${hex.slice(i, i + 2)}`);
  return `[byte[]](${bytes.join(',')})`;
}

/** null means an explicitly empty value; undefined means missing or malformed data. */
function approvedBytes(hex: unknown): string | null | undefined {
  if (hex === undefined) return undefined;
  if (hex === null || hex === '') return null;
  if (typeof hex !== 'string') return undefined;
  return hexToPsByteArray(hex) ?? undefined;
}

interface RawPrevStateJson {
  services?: Record<string, { exists?: boolean; startMode?: string; running?: boolean }>;
  tasks?: Record<
    string,
    Array<{ path?: string; name?: string; disabled?: boolean }> | { path?: string; name?: string; disabled?: boolean }
  >;
  startupApproved?: Record<string, { exists?: boolean; hex?: string }>;
  startupRefs?: Record<string, { exists?: boolean; hex?: string }>;
  uwp?: Record<string, { exists?: boolean; state?: number | null }>;
  tunings?: { pcie_aspm?: number; usb_suspend?: number; fast_startup?: number };
  powerSchemeGuid?: string;
}

export async function capturePrevStates(actions: ActionItem[], targets?: TargetMap): Promise<Map<string, Record<string, unknown>>> {
  const result = new Map<string, Record<string, unknown>>();
  const sealActions = actions.filter((a) => a.kind === 'seal_target');
  const tuningActions = actions.filter((a) => a.kind === 'set_tuning');
  if (sealActions.length === 0 && tuningActions.length === 0) return result;

  const targetFor = (key: string) => targets?.get(key) ?? builtInTarget(key);
  const defs = sealActions.map((a) => {
    const key = String(a.payload.targetKey || '');
    const def = targetFor(key);
    if (!def) throw new Error(`目标 ${key} 缺少本次扫描的授权定义`);
    return def;
  });
  const svcNames = Array.from(new Set(defs.flatMap((d) => d.serviceNames)));
  const taskFilters = Array.from(new Set(defs.flatMap((d) => d.taskFilters)));
  const runNames = Array.from(new Set(defs.flatMap((d) => d.startupRunNames || [])));
  const startupRefs = Array.from(
    new Map(defs.flatMap((d) => d.startupRefs || []).map((ref) => [startupRefKey(ref), ref])).values()
  );
  const uwpPaths = Array.from(new Set(defs.flatMap((d) => d.uwpPaths || [])));
  const tuningIds = new Set(tuningActions.map((a) => String(a.payload.tuningId || '')));

  const ps = `
$ErrorActionPreference = 'Stop'
${OPTIONAL_PROPERTY_PROBE}
$out = @{
  services        = @{}
  tasks           = @{}
  startupApproved = @{}
  startupRefs     = @{}
  uwp             = @{}
  tunings         = @{ pcie_aspm = -1; usb_suspend = -1; fast_startup = -1 }
  powerSchemeGuid = ''
}

$svcWatch = @(${svcNames.map(psq).join(', ')})
foreach ($sn in $svcWatch) { $out.services[$sn] = @{ exists = $false } }
if ($svcWatch.Count -gt 0) {
  Get-CimInstance Win32_Service -ErrorAction Stop | Where-Object { $svcWatch -contains $_.Name } | ForEach-Object {
    $out.services[$_.Name] = @{ exists = $true; startMode = $_.StartMode; running = ($_.State -eq 'Running') }
  }
}

$taskWatch = @(${taskFilters.map(psq).join(', ')})
if ($taskWatch.Count -gt 0) {
  $allTasks = @(Get-ScheduledTask -ErrorAction Stop)
  foreach ($tf in $taskWatch) {
    $matched = @()
    if ($tf -match '[*?]') {
      if ($tf.StartsWith('\\')) {
        $matched = @($allTasks | Where-Object { ($_.TaskPath + $_.TaskName) -like $tf })
      } else {
        $matched = @($allTasks | Where-Object { $_.TaskName -like $tf })
      }
    } else {
      $idx = $tf.LastIndexOf('\\')
      if ($idx -lt 0) {
        $matched = @($allTasks | Where-Object { $_.TaskName -eq $tf })
      } else {
        $tp = $tf.Substring(0, $idx + 1)
        $tn = $tf.Substring($idx + 1)
        $matched = @($allTasks | Where-Object { $_.TaskPath -eq $tp -and $_.TaskName -eq $tn })
      }
    }
    $out.tasks[$tf] = @($matched | ForEach-Object { @{ path = $_.TaskPath; name = $_.TaskName; disabled = ($_.State -eq 'Disabled') } })
  }
}

$saKey = 'HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved\\Run'
$runWatch = @(${runNames.map(psq).join(', ')})
foreach ($rn in $runWatch) {
  $item = Get-IgOptionalProperty $saKey $rn
  $val = $null
  if ($null -ne $item) { $val = $item.PSObject.Properties[$rn].Value }
  if ($null -ne $val) {
    $hex = (($val | ForEach-Object { $_.ToString('X2') }) -join '')
    $out.startupApproved[$rn] = @{ exists = $true; hex = $hex }
  } else {
    $out.startupApproved[$rn] = @{ exists = $false }
  }
}

$refWatch = @(
${startupRefs.map((ref) => `  @{ id = ${psq(startupRefKey(ref))}; path = ${psq(approvedKey(ref))}; name = ${psq(ref.name)} }`).join('\n')}
)
foreach ($r in $refWatch) {
  $item = Get-IgOptionalProperty $r.path $r.name
  $val = $null
  if ($null -ne $item) { $val = $item.PSObject.Properties[$r.name].Value }
  if ($null -ne $val) {
    $hex = (($val | ForEach-Object { $_.ToString('X2') }) -join '')
    $out.startupRefs[$r.id] = @{ exists = $true; hex = $hex }
  } else {
    $out.startupRefs[$r.id] = @{ exists = $false }
  }
}

$uwpWatch = @(${uwpPaths.map(psq).join(', ')})
foreach ($up in $uwpWatch) {
  if (Test-Path -LiteralPath $up) {
    $item = Get-IgOptionalProperty $up 'State'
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
  $hbItem = Get-IgOptionalProperty 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' 'HiberbootEnabled'
  $hb = if ($null -ne $hbItem) { $hbItem.HiberbootEnabled } else { $null }
  if ($null -ne $hb) { $out.tunings.fast_startup = [int]$hb }
}
if (${tuningIds.has('x3d_balanced_lock') ? '$true' : '$false'}) {
  $schemeLine = (powercfg /getactivescheme | Out-String).Trim()
  $gm = [regex]::Match($schemeLine, '(?<![0-9a-fA-F-])([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})(?![0-9a-fA-F-])')
  if ($gm.Success) { $out.powerSchemeGuid = $gm.Value.ToLower() }
}

Write-Output '===PREV_BEGIN==='
$out | ConvertTo-Json -Depth 8 -Compress
Write-Output '===PREV_END==='
`;

  const res = await runPsReadOnly(ps, 20000);
  if (res.exitCode !== 0) throw new Error(`读取当前设置失败，退出代码 ${res.exitCode}`);
  const match = res.stdout.match(/===PREV_BEGIN===\s*([\s\S]*?)\s*===PREV_END===/);
  if (!match) throw new Error('读取当前设置的输出不完整');
  let raw: RawPrevStateJson;
  try {
    const parsed = JSON.parse(match[1]) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('输出不是对象');
    const sections = parsed as Record<string, unknown>;
    for (const name of ['services', 'tasks', 'startupApproved', 'startupRefs', 'uwp', 'tunings']) {
      const value = sections[name];
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`缺少有效的 ${name} 段`);
    }
    if (typeof sections.powerSchemeGuid !== 'string') throw new Error('缺少有效的电源方案字段');
    raw = parsed as RawPrevStateJson;
  } catch (e) {
    throw new Error(`当前设置备份数据无效：${e instanceof Error ? e.message : String(e)}`);
  }

  const capturedServices = raw.services ?? {};
  for (const action of sealActions) {
    const def = targetFor(String(action.payload.targetKey || ''));
    if (!def) throw new Error('目标定义已失效，请重新体检');
    const services: Record<string, unknown> = {};
    for (const sn of def.serviceNames) {
      const cap = lookup(capturedServices, sn);
      if (
        !cap ||
        typeof cap.exists !== 'boolean' ||
        (cap.exists && (normalizeStartMode(cap.startMode) === null || typeof cap.running !== 'boolean'))
      ) {
        throw new Error(`服务 ${sn} 的备份数据无效`);
      }
      services[sn] = cap;
    }
    const tasks: Record<string, unknown> = {};
    for (const tf of def.taskFilters) {
      const list = lookup(raw.tasks, tf);
      const entries = list === undefined ? [] : Array.isArray(list) ? list : [list];
      if (
        list === undefined ||
        entries.some(
          (e) =>
            !e ||
            typeof e !== 'object' ||
            Array.isArray(e) ||
            typeof e.path !== 'string' ||
            typeof e.name !== 'string' ||
            !e.name ||
            typeof e.disabled !== 'boolean'
        )
      ) {
        throw new Error(`任务 ${tf} 的备份数据无效`);
      }
      tasks[tf] = entries;
    }
    const startupApproved: Record<string, unknown> = {};
    for (const rn of def.startupRunNames || []) {
      const cap = lookup(raw.startupApproved, rn);
      if (
        !cap ||
        typeof cap.exists !== 'boolean' ||
        (cap.exists && (typeof cap.hex !== 'string' || hexToPsByteArray(cap.hex) === null))
      ) {
        throw new Error(`启动项 ${rn} 的备份数据无效`);
      }
      startupApproved[rn] = cap;
    }
    const startupRefsCaptured: Record<string, unknown> = {};
    for (const ref of def.startupRefs || []) {
      const key = startupRefKey(ref);
      const cap = lookup(raw.startupRefs, key);
      if (
        !cap ||
        typeof cap.exists !== 'boolean' ||
        (cap.exists && (typeof cap.hex !== 'string' || hexToPsByteArray(cap.hex) === null))
      ) {
        throw new Error(`启动项 ${ref.name} 的备份数据无效`);
      }
      startupRefsCaptured[key] = cap;
    }
    const uwp: Record<string, unknown> = {};
    for (const up of def.uwpPaths || []) {
      const cap = lookup(raw.uwp, up);
      if (
        !cap ||
        typeof cap.exists !== 'boolean' ||
        (cap.exists && cap.state !== null && (typeof cap.state !== 'number' || !Number.isFinite(cap.state)))
      ) {
        throw new Error(`应用商店启动项 ${up} 的备份数据无效`);
      }
      uwp[up] = cap;
    }
    result.set(action.id, { services, tasks, startupApproved, startupRefs: startupRefsCaptured, uwp });
  }

  for (const action of tuningActions) {
    const tid = String(action.payload.tuningId || '');
    if (tid === 'x3d_balanced_lock') {
      const guid = raw.powerSchemeGuid ?? '';
      if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(guid)) {
        throw new Error('无法读取当前电源方案');
      }
      result.set(action.id, { tuningId: tid, previousSchemeGuid: guid });
    } else if (tid === 'pcie_aspm' || tid === 'usb_suspend' || tid === 'fast_startup') {
      const val = raw.tunings?.[tid];
      if (typeof val !== 'number' || !Number.isFinite(val)) throw new Error(`无法读取 ${tid} 的当前值`);
      const valid = tid === 'pcie_aspm' ? val >= 0 && val <= 2 : val === 0 || val === 1;
      if (!valid) throw new Error(`无法读取 ${tid} 的当前值`);
      result.set(action.id, { tuningId: tid, previousValue: val });
    }
  }
  return result;
}

const APPROVED_OFF = '[byte[]](0x03,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)';
const APPROVED_ON = '[byte[]](0x02,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00,0x00)';
const APPROVED_OFF_HEX = `03${'00'.repeat(11)}`;
const APPROVED_ON_HEX = `02${'00'.repeat(11)}`;

/** Remove a property only when it exists, but never hide an access or read error. */
function removePropertyPs(target: string, name: string): string {
  const literal = psq(target);
  const property = psq(name);
  return `if (Test-Path -LiteralPath ${literal}) { $item = Get-ItemProperty -LiteralPath ${literal} -ErrorAction Stop; if ($null -ne $item.PSObject.Properties[${property}]) { Remove-ItemProperty -LiteralPath ${literal} -Name ${property} -ErrorAction Stop } }`;
}

/** Writes (or, with null, removes) a StartupApproved value - the same switch Task Manager flips. */
function approvedPs(ref: StartupRef, bytes: string | null): string {
  const key = psq(approvedKey(ref));
  if (!bytes) return removePropertyPs(approvedKey(ref), ref.name);
  return `if (-not (Test-Path -LiteralPath ${key})) { New-Item -Path ${key} -Force -ErrorAction Stop | Out-Null }\nSet-ItemProperty -LiteralPath ${key} -Name ${psq(ref.name)} -Value (${bytes}) -Type Binary -ErrorAction Stop`;
}

/** StartupTaskState: 2 is enabled, 1 is "disabled by the user", which Task Manager and Settings both show. */
function storePs(item: StartupItem, state: number): string {
  return `Set-ItemProperty -LiteralPath ${psq(`${STORE_ROOT}\\${item.name}`)} -Name 'State' -Value ${Math.trunc(state)} -Type DWord -ErrorAction Stop`;
}

function splitTask(full: string): { dir: string; name: string } {
  const idx = full.lastIndexOf('\\');
  return idx < 0 ? { dir: '\\', name: full } : { dir: full.slice(0, idx + 1), name: full.slice(idx + 1) };
}

const SEAL_PROBE_PS = `${OPTIONAL_PROPERTY_PROBE}
function Get-IgServices {
  param([string[]]$Name)
  try { return @(Get-Service -Name $Name -ErrorAction Stop) }
  catch { if (Get-IgIsNotFound $_) { return @() }; throw }
}
function Get-IgScheduledTasks {
  param([string]$TaskPath, [string]$TaskName, [string]$Filter)
  try {
    if ($Filter) {
      if ($Filter.StartsWith('\\')) { return @(Get-ScheduledTask -ErrorAction Stop | Where-Object { ($_.TaskPath + $_.TaskName) -like $Filter }) }
      return @(Get-ScheduledTask -ErrorAction Stop | Where-Object { $_.TaskName -like $Filter })
    }
    if ($TaskPath) { return @(Get-ScheduledTask -TaskPath $TaskPath -TaskName $TaskName -ErrorAction Stop) }
    return @(Get-ScheduledTask -TaskName $TaskName -ErrorAction Stop)
  } catch { if (Get-IgIsNotFound $_) { return @() }; throw }
}
function Get-IgProcesses {
  param([string[]]$Name)
  if (-not $Name -or $Name.Count -eq 0) {
    return @(Invoke-IgRead { Get-Process -ErrorAction Stop })
  }
  $found = @{}
  foreach ($n in $Name) {
    if (-not $n) { continue }
    $items = Invoke-IgRead { Get-Process -Name ([WildcardPattern]::Escape([string]$n)) -ErrorAction Stop } -AllowNotFound
    if ($null -eq $items) { continue }
    foreach ($p in @($items)) { $found[[string]$p.Id] = $p }
  }
  return @($found.Values)
}
`;

function buildSealTargetPs(def: SealedTargetDef): string {
  const lines: string[] = [SEAL_PROBE_PS, `Write-Output ${psq(`>>> Sealing target: ${def.label}`)}`];
  const forEachTask =
    `ForEach-Object { Stop-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction SilentlyContinue; ` +
    `try { Disable-ScheduledTask -TaskPath $_.TaskPath -TaskName $_.TaskName -ErrorAction Stop | Out-Null } ` +
    `catch { $__sealFailed = $true; Write-Output (${psq('>>> Error 计划任务禁用失败: ')} + $_.Exception.Message) } }`;

  for (const tf of def.taskFilters) {
    if (hasTaskWildcard(tf)) {
      if (tf.startsWith('\\')) {
        lines.push(`Get-IgScheduledTasks -Filter ${psq(tf)} | ${forEachTask}`);
      } else {
        lines.push(`Get-IgScheduledTasks -Filter ${psq(tf)} | ${forEachTask}`);
      }
    } else if (!tf.includes('\\')) {
      lines.push(`Get-IgScheduledTasks -TaskName ${psq(tf)} | ${forEachTask}`);
    } else {
      const t = splitTask(tf);
      lines.push(`Get-IgScheduledTasks -TaskPath ${psq(t.dir)} -TaskName ${psq(t.name)} | ${forEachTask}`);
    }
  }

  const serviceMode = def.serviceMode === 'Disabled' ? 'Disabled' : 'Manual';
  for (const sn of def.serviceNames) {
    lines.push(
      `if (@(Get-IgServices -Name ${psq(sn)}).Count -gt 0) { try { Set-Service -Name ${psq(sn)} -StartupType ${serviceMode} -ErrorAction Stop; Stop-Service -Name ${psq(sn)} -Force -ErrorAction Stop } catch { $__sealFailed = $true; Write-Output (${psq(`>>> Error 服务 ${sn} 禁用失败: `)} + $_.Exception.Message) } }`
    );
  }

  const wrapApproved = (ref: StartupRef, what: string) =>
    `try {\n$ErrorActionPreference = 'Stop'\n${approvedPs(ref, APPROVED_OFF)}\n} catch { $__sealFailed = $true; Write-Output (${psq(`>>> Error 启动项 ${what} 禁用失败: `)} + $_.Exception.Message) } finally { $ErrorActionPreference = 'Continue' }`;
  for (const rn of def.startupRunNames || []) lines.push(wrapApproved({ hive: 'HKCU', sub: 'Run', name: rn }, rn));
  for (const ref of def.startupRefs || []) lines.push(wrapApproved(ref, ref.name));

  for (const up of def.uwpPaths || []) {
    lines.push(
      `if (Test-Path ${psq(up)}) { try { Set-ItemProperty -Path ${psq(up)} -Name 'State' -Value 1 -ErrorAction Stop } catch { $__sealFailed = $true; Write-Output (${psq(`>>> Error 应用商店启动项 ${up} 禁用失败: `)} + $_.Exception.Message) } }`
    );
  }

  // The promise that protected programs are never ended holds here too: a protected process may have
  // started after this folder was cleared at scan time, and this script runs elevated. .NET regex is
  // case-sensitive by default while the JS list is not, and process names mix cases.
  const notProtected = `-not [regex]::IsMatch($_.ProcessName, ${psq(PROTECTED_PROGRAM_PATTERN)}, [System.Text.RegularExpressions.RegexOptions]::IgnoreCase)`;
  if (def.folder) {
    lines.push(
      `try { Get-IgProcesses | Where-Object { $_.Path -and $_.Path.StartsWith(${psq(def.folder + '\\')}, [StringComparison]::OrdinalIgnoreCase) -and ${notProtected} } | Stop-Process -Force -ErrorAction Stop } catch { $__sealFailed = $true; Write-Output (${psq('>>> Error 结束后台进程失败: ')} + $_.Exception.Message) }`
    );
  } else if (def.processNames.length > 0) {
    lines.push(
      `try { $targets = @(Get-IgProcesses -Name ${def.processNames.map(psq).join(',')}); $ambiguous = @($targets | Group-Object -Property ProcessName | Where-Object { $group = $_; $paths = @($group.Group | Where-Object { $_.Path } | Select-Object -ExpandProperty Path -Unique); $paths.Count -gt 1 -or @($group.Group | Where-Object { -not $_.Path }).Count -gt 0 }); if ($ambiguous.Count -gt 0) { throw '同名进程位于不同目录或路径不可读' }; $targets | Where-Object { ${notProtected} } | Stop-Process -Force -ErrorAction Stop } catch { $__sealFailed = $true; Write-Output (${psq('>>> Error 结束后台进程失败: ')} + $_.Exception.Message) }`
    );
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
  if (item.source === 'service') {
    const original = normalizeStartMode(item.serviceStartMode || '');
    const mode = enable && (original === 'Boot' || original === 'System') ? original : enable ? 'Automatic' : 'Manual';
    return `Set-Service -Name ${psq(item.name)} -StartupType ${mode} -ErrorAction Stop`;
  }
  return '';
}

function snapshotTarget(item: SnapshotItemRecord): SealedTargetDef | undefined {
  return builtInTarget(String(item.payload.targetKey || ''));
}

export function buildRollbackPsForItem(item: SnapshotItemRecord, targets?: TargetMap, currentStartup?: StartupItem): string {
  if (item.kind === 'set_startup') {
    const prev = item.prevState as { item?: StartupItem } | undefined;
    const before = prev?.item;
    const current = currentStartup ?? before;
    if (
      !before ||
      typeof before !== 'object' ||
      !current ||
      typeof current !== 'object' ||
      typeof before.id !== 'string' ||
      !before.id ||
      typeof before.source !== 'string' ||
      typeof before.name !== 'string' ||
      !before.name ||
      typeof before.command !== 'string' ||
      typeof before.programKey !== 'string' ||
      typeof before.enabled !== 'boolean' ||
      typeof current.command !== 'string' ||
      typeof current.programKey !== 'string'
    ) {
      return '';
    }
    // The current scan, not an editable snapshot, chooses the object to restore. All identity
    // fields must still match; a replaced entry with the same name is not silently rolled back.
    if (currentStartup && (before.id !== current.id || before.source !== current.source || before.name !== current.name || before.command !== current.command || before.programKey !== current.programKey)) return '';
    const ref = startupRef(current);
    if (ref) {
      const bytes = approvedBytes(before.approvedHex);
      return bytes === undefined ? '' : approvedPs(ref, bytes);
    }
    if (current.source === 'store') {
      return typeof before.storeState === 'number' && Number.isInteger(before.storeState) && before.storeState >= 0 && before.storeState <= 4
        ? storePs(current, before.storeState)
        : '';
    }
    if (current.source === 'service') {
      const mode = normalizeStartMode(before.serviceStartMode);
      return mode ? `Set-Service -Name ${psq(current.name)} -StartupType ${mode} -ErrorAction Stop` : '';
    }
    if (current.source === 'task') {
      const t = splitTask(current.name);
      return `${before.enabled ? 'Enable' : 'Disable'}-ScheduledTask -TaskPath ${psq(t.dir)} -TaskName ${psq(t.name)} -ErrorAction Stop | Out-Null`;
    }
    return '';
  }

  if (item.kind === 'seal_target') {
    const targetKey = String(item.payload.targetKey || '');
    const def = targets?.get(targetKey) ?? snapshotTarget(item);
    if (!def) return '';
    // Every section written by capturePrevStates is required. Missing captures are not permission
    // to guess Automatic/enabled values from an editable snapshot.
    const rawPrev = item.prevState;
    if (!rawPrev || typeof rawPrev !== 'object' || Array.isArray(rawPrev)) return '';
    const sections = rawPrev as Record<string, unknown>;
    const section = (name: string): Record<string, unknown> | null => {
      const value = sections[name];
      return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
    };
    const services = section('services');
    const tasks = section('tasks');
    const startupApproved = section('startupApproved');
    const startupRefsMissing = sections.startupRefs === undefined;
    const startupRefs = startupRefsMissing ? {} : section('startupRefs');
    const uwp = section('uwp');
    if (!services || !tasks || !startupApproved || !startupRefs || !uwp) return '';
    const lines: string[] = [];
    const approvedCapture = (record: Record<string, unknown>, key: string): string | null | undefined => {
      const cap = lookup(record, key) as { exists?: unknown; hex?: unknown } | undefined;
      if (!cap || typeof cap.exists !== 'boolean') return undefined;
      if (!cap.exists) return null;
      if (typeof cap.hex !== 'string' || hexToPsByteArray(cap.hex) === null) return undefined;
      return approvedBytes(cap.hex);
    };

    let legacyStartup: unknown[] | undefined;
    if (startupRefsMissing && (def.startupRefs?.length ?? 0) > 0) {
      const before = sections.before;
      const startup = before && typeof before === 'object' && !Array.isArray(before)
        ? (before as Record<string, unknown>).startup
        : undefined;
      if (!Array.isArray(startup)) return '';
      legacyStartup = startup;
    }
    for (const ref of def.startupRefs || []) {
      let bytes: string | null | undefined;
      if (startupRefsMissing) {
        const matches = (legacyStartup ?? []).filter((candidate) => {
          if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) return false;
          const item = candidate as StartupItem;
          if (typeof item.source !== 'string' || typeof item.name !== 'string') return false;
          const capturedRef = startupRef(item);
          if (!capturedRef) return false;
          return capturedRef.hive === ref.hive && capturedRef.sub === ref.sub && capturedRef.name === ref.name;
        });
        if (matches.length !== 1 || typeof (matches[0] as StartupItem).approvedHex !== 'string') return '';
        bytes = approvedBytes((matches[0] as StartupItem).approvedHex);
      } else {
        bytes = approvedCapture(startupRefs, startupRefKey(ref));
      }
      if (bytes === undefined) return '';
      lines.push(approvedPs(ref, bytes));
    }

    for (const sn of def.serviceNames) {
      const cap = lookup(services, sn) as { exists?: unknown; startMode?: unknown; running?: unknown } | undefined;
      if (!cap || typeof cap !== 'object' || Array.isArray(cap) || (cap.exists !== undefined && typeof cap.exists !== 'boolean')) return '';
      if (cap.exists === false) continue;
      // Before exists was recorded, a valid StartMode plus running flag already proved existence.
      const startMode = normalizeStartMode(cap.startMode);
      if (!startMode || typeof cap.running !== 'boolean') return '';
      const startClause = cap.running ? `; Start-Service -Name ${psq(sn)} -ErrorAction Stop` : '';
      // A service captured as present must still be present; do not silently skip a failed read.
      lines.push(`Set-Service -Name ${psq(sn)} -StartupType ${startMode} -ErrorAction Stop${startClause}`);
    }

    for (const tf of def.taskFilters) {
      const captured = lookup(tasks, tf);
      if (!Array.isArray(captured)) return '';
      for (const e of captured) {
        if (
          !e ||
          typeof e !== 'object' ||
          Array.isArray(e) ||
          typeof e.path !== 'string' ||
          !e.path.startsWith('\\') ||
          typeof e.name !== 'string' ||
          !e.name ||
          typeof e.disabled !== 'boolean'
        ) {
          return '';
        }
        if (!e.disabled) lines.push(`Enable-ScheduledTask -TaskPath ${psq(e.path)} -TaskName ${psq(e.name)} -ErrorAction Stop | Out-Null`);
      }
    }

    if (def.startupRunNames && def.startupRunNames.length > 0) {
      for (const rn of def.startupRunNames) {
        const ref: StartupRef = { hive: 'HKCU', sub: 'Run', name: rn };
        const bytes = approvedCapture(startupApproved, rn);
        if (bytes === undefined) return '';
        lines.push(approvedPs(ref, bytes));
      }
    }

    if (def.uwpPaths && def.uwpPaths.length > 0) {
      for (const up of def.uwpPaths) {
        const cap = lookup(uwp, up) as { exists?: unknown; state?: unknown } | undefined;
        if (!cap || typeof cap.exists !== 'boolean') return '';
        if (!cap.exists || cap.state === null) {
          lines.push(removePropertyPs(up, 'State'));
          continue;
        }
        if (typeof cap.state !== 'number' || !Number.isFinite(cap.state)) return '';
        lines.push(`Set-ItemProperty -LiteralPath ${psq(up)} -Name 'State' -Value ${Math.trunc(cap.state)} -Type DWord -ErrorAction Stop`);
      }
    }
    return lines.length > 0 ? [`Write-Output ${psq(`<<< Rolling back target: ${def.label}`)}`, ...lines].join('\n') : '';
  }

  if (item.kind === 'set_tuning') {
    const tid = String(item.payload.tuningId || '');
    const rawPrev = item.prevState?.previousValue;
    const prevValue = typeof rawPrev === 'number' ? rawPrev : undefined;
    if (tid === 'pcie_aspm') {
      if (prevValue === undefined || prevValue < 0 || prevValue > 2) return '';
      const v = prevValue;
      return `powercfg /setacvalueindex SCHEME_CURRENT SUB_PCIEXPRESS ee12f906-d277-404b-b6da-e5fa1a576df5 ${v}\nif ($LASTEXITCODE -ne 0) { throw 'powercfg /setacvalueindex failed' }\npowercfg /setactive SCHEME_CURRENT\nif ($LASTEXITCODE -ne 0) { throw 'powercfg /setactive failed' }`;
    }
    if (tid === 'usb_suspend') {
      if (prevValue !== 0 && prevValue !== 1) return '';
      const v = prevValue;
      return `powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 ${v}\nif ($LASTEXITCODE -ne 0) { throw 'powercfg /setacvalueindex failed' }\npowercfg /setactive SCHEME_CURRENT\nif ($LASTEXITCODE -ne 0) { throw 'powercfg /setactive failed' }`;
    }
    if (tid === 'fast_startup') {
      if (prevValue !== 0 && prevValue !== 1) return '';
      const v = prevValue;
      return `Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value ${v} -Type DWord -ErrorAction Stop`;
    }
    if (tid === 'x3d_balanced_lock') {
      const prevGuid = String(item.prevState?.previousSchemeGuid || '');
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(prevGuid)) {
        return `powercfg /setactive ${prevGuid}\nif ($LASTEXITCODE -ne 0) { throw 'powercfg /setactive failed' }`;
      }
    }
  }
  return '';
}

function settleExecution(record: SnapshotRecord, changed: ReadonlySet<string>, userAttempted: ReadonlySet<string>, adminActions: ActionItem[], notNeeded: ReadonlySet<string>, unknownAdmin = false, uncertainAdmin?: ReadonlySet<string>): void {
  const adminIds = new Set(adminActions.map((a) => a.id));
  for (const item of record.items) {
    if (notNeeded.has(item.actionId)) item.execution = 'not_needed';
    else if (changed.has(item.actionId)) item.execution = 'confirmed';
    else if (userAttempted.has(item.actionId)) item.execution = 'failed';
    else if (adminIds.has(item.actionId)) item.execution = unknownAdmin || uncertainAdmin?.has(item.actionId) ? 'unknown' : 'failed';
    else item.execution = 'unknown';
  }
}

function confirmedPrefix(total: number, success: boolean, failedIndex?: number): number {
  if (success) return total;
  return failedIndex === undefined || failedIndex < 0 || failedIndex >= total ? 0 : failedIndex;
}

function adminBatchPs(blocks: string[]): string {
  // A failing step exits ADMIN_FAILURE_BASE + its zero-based index. The launcher's exit code is therefore a trusted
  // progress report; the user-writable diagnostic log is not needed to determine what completed.
  return `${blocks
    .map(
      (block, index) => `$__adminIndex = ${index}
try {
  $__adminOutput = @(& {
    $ErrorActionPreference = 'Stop'
    ${block}
  } 2>&1)
  $__adminOutput | ForEach-Object { Write-Output $_ }
  if (@($__adminOutput | Where-Object { [string]$_ -match '^>>> Error' }).Count -gt 0) { exit ${ADMIN_FAILURE_BASE + index} }
} catch {
  Write-Output (${psq(`>>> Error 管理员操作第 ${index + 1} 项: `)} + $_.Exception.Message)
  exit ${ADMIN_FAILURE_BASE + index}
}`
    )
    .join('\n\n')}\nexit 0`;
}

function writeSnapshotJson(file: string, value: unknown): void {
  writeFileAtomic(file, JSON.stringify(value, null, 2));
}

function writeRollbackScript(scriptPath: string, snapshotId: string, items: SnapshotItemRecord[], targets?: TargetMap): void {
  if (pathHasLink(scriptPath)) throw new Error('rollback script is linked');
  const blocks = items.map((item) => buildRollbackPsForItem(item, targets)).filter(Boolean);
  const body = blocks.length > 0
    ? blocks
        .map(
          (block, index) =>
            `try {\n$ErrorActionPreference = 'Stop'\n${block}\n} catch { Write-Output (${psq(`>>> Error 撤销备份 ${snapshotId} 第 ${index + 1} 项: `)} + $_.Exception.Message); exit 1 }`
        )
        .join('\n\n')
    : `Write-Output "No reversible changes for ${snapshotId}."`;
  const script = `\uFEFF[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n# iSweep Auto-Generated Rollback Script (${snapshotId})\n$ErrorActionPreference = 'Stop'\n${body}\n${blocks.length > 0 ? `Write-Output "Rollback completed for ${snapshotId}."` : ''}\n`;
  writeFileAtomic(scriptPath, script);
}

/** What the last scan saw. Actions name things by id only; the details are looked up here. */
export interface ExecuteContext {
  apps: BackgroundApp[];
  startup: StartupItem[];
  /** Built-in programs as last checked. */
  sealed?: { key: string; memMb: number; blocked?: boolean }[];
  /** Current read-only evidence supplied by the main process. */
  processes?: SystemScanReport['processes'];
  anomalies?: SystemScanReport['anomalies'];
  tunings?: SystemScanReport['tunings'];
  /** IPC calls use this to reject actions not present in the latest report. */
  strict?: boolean;
}

function appTargetDefinition(app: BackgroundApp, startup: StartupItem[]): SealedTargetDef {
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
    sideEffect: `结束 ${app.label} 的后台进程，并关闭其开机启动、服务和计划任务，不卸载软件。`,
    rollbackHint: '可在“更改记录”中恢复。'
  };
  return def;
}

/** Saves a definition for a discovered program so it can be blocked, watched and restored. */
function defineAppTarget(app: BackgroundApp, startup: StartupItem[]): SealedTargetDef {
  return saveCustomTarget(appTargetDefinition(app, startup));
}

function targetFromEvidence(key: string, ctx: ExecuteContext): SealedTargetDef | undefined {
  const app = ctx.apps.find((candidate) => candidate.key === key);
  if (!app) return undefined;
  const def = cleanTarget(appTargetDefinition(app, ctx.startup));
  return def?.key === key ? def : undefined;
}

function strictKillAllowed(action: ActionItem, ctx: ExecuteContext): boolean {
  const name = String(action.payload.processName || '').toLowerCase();
  const path = String(action.payload.processPath || '').toLowerCase();
  const matches = ctx.processes?.filter((p) => p.name.toLowerCase() === name);
  const process = path
    ? matches?.find((p) => (p.path || p.iconPath || '').toLowerCase() === path)
    : matches?.length === 1
      ? matches[0]
      : undefined;
  if ((!path && matches && matches.length > 1) || (path && action.id !== killActionId(String(action.payload.processName || ''), path))) return false;
  if (process && (process.isSystem || process.isProtected)) return false;
  return Boolean(process || ctx.anomalies?.some((p) =>
    p.processName.toLowerCase() === name && (!path || (p.processPath || '').toLowerCase() === path)
  ));
}

export async function executeActionPlan(
  requested: ActionItem[],
  ctx: ExecuteContext,
  onStep: (step: ExecStep) => void = () => {}
): Promise<ExecuteResult> {
  if (!Array.isArray(requested) || requested.length === 0) {
    return { success: false, logs: [], error: '未选择任何项目' };
  }

  const startupItems = new Map<string, StartupItem>();
  const sealedBefore = new Map<string, { mb: number; startup: StartupItem[]; blocked: boolean; startupIds: string[] }>();
  const executionTargets = new Map<string, SealedTargetDef>();
  const unique = new Map<string, ActionItem>();
  for (const action of requested) {
    if (
      !action ||
      typeof action !== 'object' ||
      typeof action.id !== 'string' ||
      !action.id ||
      !['kill_process', 'seal_target', 'set_startup', 'set_tuning'].includes(action.kind) ||
      !action.payload ||
      typeof action.payload !== 'object'
    ) {
      continue;
    }
    const key = action.kind === 'kill_process' ? `${action.id}|${String(action.payload.processPath || '').toLowerCase()}` : action.id;
    if (!unique.has(key)) unique.set(key, action);
  }
  const killValidity = new Map<ActionItem, boolean>();
  if (ctx.strict) {
    for (const action of unique.values()) if (action.kind === 'kill_process') killValidity.set(action, strictKillAllowed(action, ctx));
    if ([...killValidity.values()].includes(false)) return { success: false, logs: [], error: '所选进程已发生变化或路径不明确，请重新体检后再试' };
  }
  const actions = [...unique.values()].filter((a) => {
    if (ctx.strict && a.kind === 'kill_process' && killValidity.get(a) === false) return false;
    if (ctx.strict && a.kind === 'set_tuning') {
      const tuning = ctx.tunings?.find((t) => t.id === a.payload.tuningId);
      const expected = tuning && !tuning.locked ? (tuning.isOptimized ? 1 : tuning.targetValue) : null;
      if (!tuning || expected === null || Number(a.payload.value) !== expected) return false;
    }
    if (a.kind === 'set_startup') {
      const item = ctx.startup.find((s) => s.id === String(a.payload.startupId || ''));
      // A protected program may be put back when something else switched it off, never switched off.
      if (!item || (item.locked && a.payload.enable !== true)) return false;
      if (ctx.strict && (a.id !== `startup_${item.id}` || a.payload.enable !== !item.enabled)) return false;
      startupItems.set(a.id, item);
    }
    if (a.kind === 'seal_target') {
      const key = String(a.payload.targetKey || '');
      if (ctx.strict && a.id !== `seal_${key}`) return false;
      const app = ctx.apps.find((x) => x.key === key);
      const builtIn = builtInTarget(key);
      if (ctx.strict && builtIn && !ctx.sealed?.some((t) => t.key === key)) return false;
      // Built-ins are reviewed in code. Custom targets must be rebuilt from this scan's evidence;
      // an editable targets.json entry on its own never authorizes an elevated operation.
      const def = builtIn ?? (app ? defineAppTarget(app, ctx.startup) : undefined);
      if (!def) return false;
      executionTargets.set(key, def);
      // What it holds and starts now, to compare with after the next sign-in.
      const own = new Set(startupEntriesOf(def, ctx.startup).map((e) => e.id));
      const folder = def.folder?.toLowerCase();
      const prior = ctx.sealed?.find((t) => t.key === key);
      sealedBefore.set(a.id, {
        mb: app?.memMb ?? prior?.memMb ?? 0,
        startup: ctx.startup.filter((s) => s.enabled && s.source !== 'service' && (own.has(s.id) || (Boolean(folder) && s.programKey === folder))),
        blocked: prior?.blocked === true,
        startupIds: [...own]
      });
      return true;
    }
    return true;
  });
  if (actions.length === 0) {
    return { success: false, logs: [], error: '所选项目已发生变化，请重新体检后再试' };
  }

  onStep('backup');
  let prevStates: Map<string, Record<string, unknown>>;
  try {
    prevStates = await capturePrevStates(actions, executionTargets);
  } catch (e) {
    const detail = e instanceof Error ? e.message : String(e);
    return { success: false, logs: [], error: `无法备份当前设置，未做任何更改：${detail}` };
  }
  // A reversible action must have its actual previous state before anything is changed.
  if (actions.some((a) => (a.kind === 'seal_target' || a.kind === 'set_tuning') && !prevStates.has(a.id))) {
    return { success: false, logs: [], error: '无法备份当前设置，未做任何更改；请重试' };
  }
  for (const [id, item] of startupItems) prevStates.set(id, { item });
  for (const [id, before] of sealedBefore) prevStates.set(id, { ...prevStates.get(id), before });

  if (!snapshotsDirUsable()) return { success: false, logs: [], error: '备份目录无效，未做任何更改' };
  const baseId = makeSnapshotId();
  let snapshotId = '';
  let snapDir = '';
  for (let i = 0; i < 100; i++) {
    const candidate = i === 0 ? baseId : `${baseId}_${i + 1}`;
    const dir = path.join(getSnapshotsDir(), candidate);
    try {
      fs.mkdirSync(dir);
      snapshotId = candidate;
      snapDir = dir;
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
    }
  }
  if (!snapDir) throw new Error('无法创建备份文件夹');

  const logs: string[] = [];
  const snapItems: SnapshotItemRecord[] = actions.map((a) => {
    const item: SnapshotItemRecord = {
      actionId: a.id,
      kind: a.kind,
      title: a.title,
      rollbackHint: a.rollbackNote,
      reversible: a.kind === 'seal_target' || a.kind === 'set_tuning' || a.kind === 'set_startup',
      prevState: prevStates.get(a.id),
      payload: a.payload,
      execution: 'unknown'
    };
    if (item.reversible && !buildRollbackPsForItem(item, executionTargets)) {
      item.reversible = false;
    }
    return item;
  });

  // 1. Always write standalone rollback.ps1 and snapshot.json BEFORE changing system state
  const rollbackScriptPath = path.join(snapDir, 'rollback.ps1');
  const snapJsonPath = path.join(snapDir, 'snapshot.json');
  if (pathHasLink(snapDir) || pathHasLink(rollbackScriptPath) || pathHasLink(snapJsonPath)) throw new Error('备份路径无效');
  writeRollbackScript(rollbackScriptPath, snapshotId, snapItems, executionTargets);

  const record: SnapshotRecord = {
    id: snapshotId,
    timestamp: new Date().toISOString(),
    summary: actions.map((a) => a.title).slice(0, 3).join(' · ') + (actions.length > 3 ? ` 等 ${actions.length} 项` : ''),
    items: snapItems,
    rollbackScriptPath
  };
  writeSnapshotJson(snapJsonPath, record);
  logs.push(`已备份: ${snapJsonPath}`);

  onStep('user');
  // 2. Execute non-admin actions first (Zero UAC)
  const adminSnippets: string[] = [];
  const adminActions: ActionItem[] = [];
  const userBlocks: { action: ActionItem; block: string; marker: string }[] = [];
  const sealedKeys: string[] = [];
  /** Only outcomes confirmed by the relevant PowerShell result count as changes. */
  const changedActions = new Set<string>();
  const userActionIds = new Set<string>();
  const notNeededActions = new Set<string>();

  for (const action of actions) {
    if (action.kind === 'kill_process') {
      // The name is quoted and wildcard-escaped, never rewritten: stripping characters would turn
      // "notepad++" into "notepad" and end a different program.
      const pname = String(action.payload.processName || '');
      const processPath = String(action.payload.processPath || '');
      const display = processPath ? `${pname} · ${processPath}` : pname;
      const matches = ctx.processes?.filter((p) => p.name.toLowerCase() === pname.toLowerCase());
      const currentProcess = processPath
        ? matches?.find((p) => (p.path || p.iconPath || '').toLowerCase() === processPath.toLowerCase())
        : matches?.length === 1
          ? matches[0]
          : undefined;
      if (currentProcess?.isSystem || currentProcess?.isProtected) {
        logs.push(`>>> Error ${display} 是系统或受保护进程，未结束`);
        continue;
      }
      if (isProtectedProgram(pname)) {
        logs.push(`>>> Error ${display} 是受保护的程序，未结束`);
      } else if (!pname) {
        logs.push('>>> Error 未指定要结束的进程');
      } else {
        userActionIds.add(action.id);
        const pathFilter = processPath
          ? `$targets = @($targets | Where-Object { $_.Path -and [string]::Equals($_.Path, ${psq(processPath)}, [StringComparison]::OrdinalIgnoreCase) })`
          : `$paths = @($targets | Where-Object { $_.Path } | Select-Object -ExpandProperty Path -Unique)\nif ($paths.Count -gt 1 -or @($targets | Where-Object { -not $_.Path }).Count -gt 0) { Write-Output 'RG_KILL=ambiguous'; exit 1 }`;
        const killRes = await runPsReadOnly(`$ErrorActionPreference = 'Stop'
try {
  $targets = @(Get-Process -Name ([WildcardPattern]::Escape(${psq(pname)})) -ErrorAction SilentlyContinue)
  ${pathFilter}
  if ($targets.Count -eq 0) { Write-Output 'RG_KILL=not_found'; exit 0 }
  $targets | Stop-Process -Force -ErrorAction Stop
  Write-Output 'RG_KILL=stopped'
} catch {
  Write-Output ('RG_KILL=failed: ' + $_.Exception.Message)
  exit 1
}`);
        const km = killRes.stdout.match(/RG_KILL=(\w+)(?::\s*(.*))?/);
        if (km && km[1] === 'stopped') {
          changedActions.add(action.id);
          logs.push(`[进程] 已结束 ${display}`);
        } else if (km && km[1] === 'not_found') {
          notNeededActions.add(action.id);
          logs.push(`[进程] ${display} 当前未在运行，无需结束`);
        } else {
          logs.push(`>>> Error 结束 ${display} 失败${km?.[2]?.trim() ? `：${km[2].trim()}` : ''}`);
        }
      }
    } else if (action.kind === 'seal_target') {
      const targetKey = String(action.payload.targetKey || '');
      const snippet = buildSealTargetPs(executionTargets.get(targetKey)!);
      if (snippet) {
        // Per-target outcome markers are diagnostics; the elevated exit code is authoritative.
        adminActions.push(action);
        adminSnippets.push(
          `$__sealFailed = $false\ntry {\n$ErrorActionPreference = 'Stop'\n${snippet}\n} catch { $__sealFailed = $true; Write-Output (${psq(`>>> Error 封禁 ${targetKey} 失败: `)} + $_.Exception.Message) }\nif ($__sealFailed) { Write-Output (${psq(`>>> Error 封禁 ${targetKey} 失败: 有项目未禁用`)}) } else { Write-Output ${psq(`>>> SEALED ${targetKey}`)} }`
        );
        sealedKeys.push(targetKey);
      }
    } else if (action.kind === 'set_startup') {
      const item = startupItems.get(action.id)!;
      const enable = action.payload.enable === true;
      const startupPs = buildStartupPs(item, enable);
      if (!startupPs) {
        logs.push(`>>> Error 开机启动项 ${item.label}: 不支持的启动方式`);
        continue;
      }
      // One try per entry so a single refusal does not stop the others.
      const marker = `>>> USER_OK ${userBlocks.length}`;
      const successMarker = item.requiresAdmin ? '' : `\nWrite-Output ${psq(marker)}`;
      const block = `try {\n$ErrorActionPreference = 'Stop'\n${startupPs}\nWrite-Output ${psq(`>>> ${enable ? '开启' : '关闭'}开机启动: ${item.label}`)}${successMarker}\n} catch { Write-Output (${psq(`>>> Error 开机启动项 ${item.label}: `)} + $_.Exception.Message) } finally { $ErrorActionPreference = 'Continue' }`;
      if (item.requiresAdmin) {
        adminActions.push(action);
        adminSnippets.push(block);
      } else {
        userActionIds.add(action.id);
        userBlocks.push({ action, block, marker });
      }
    } else if (action.kind === 'set_tuning') {
      const tid = String(action.payload.tuningId || '');
      const rawVal = Number(action.payload.value);
      const val = Number.isInteger(rawVal) ? rawVal : null;
      if (
        (tid === 'pcie_aspm' && val !== null && val >= 0 && val <= 2) ||
        (tid === 'usb_suspend' && (val === 0 || val === 1)) ||
        (tid === 'fast_startup' && (val === 0 || val === 1)) ||
        tid === 'x3d_balanced_lock'
      ) {
        adminActions.push(action);
      }
      if (tid === 'pcie_aspm' && val !== null && val >= 0 && val <= 2) {
        adminSnippets.push(
          `Write-Output ${psq(`>>> Setting PCIe ASPM AC = ${val}`)}
powercfg /setacvalueindex SCHEME_CURRENT SUB_PCIEXPRESS ee12f906-d277-404b-b6da-e5fa1a576df5 ${val}
if ($LASTEXITCODE -ne 0) { Write-Output ${psq('>>> Error 设置 PCIe 省电失败')} }
powercfg /setactive SCHEME_CURRENT
if ($LASTEXITCODE -ne 0) { Write-Output ${psq('>>> Error 应用电源计划失败')} }`
        );
      } else if (tid === 'usb_suspend' && (val === 0 || val === 1)) {
        adminSnippets.push(
          `Write-Output ${psq(`>>> Setting USB Selective Suspend AC = ${val}`)}
powercfg /setacvalueindex SCHEME_CURRENT 2a737441-1930-4402-8d77-b2bebba308a3 48e6b7a6-50f5-4782-a5d4-53bb8f07e226 ${val}
if ($LASTEXITCODE -ne 0) { Write-Output ${psq('>>> Error 设置 USB 选择性暂停失败')} }
powercfg /setactive SCHEME_CURRENT
if ($LASTEXITCODE -ne 0) { Write-Output ${psq('>>> Error 应用电源计划失败')} }`
        );
      } else if (tid === 'fast_startup' && (val === 0 || val === 1)) {
        adminSnippets.push(
          `Write-Output ${psq(`>>> Setting FastStartup HiberbootEnabled = ${val}`)}
try { Set-ItemProperty -Path 'HKLM:\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Power' -Name 'HiberbootEnabled' -Value ${val} -Type DWord -ErrorAction Stop } catch { Write-Output (${psq('>>> Error 设置快速启动失败: ')} + $_.Exception.Message) }`
        );
      } else if (tid === 'x3d_balanced_lock') {
        adminSnippets.push(
          `Write-Output ${psq('>>> Setting balanced power plan')}
powercfg /setactive ${BALANCED_PLAN_GUID}
if ($LASTEXITCODE -ne 0) { Write-Output ${psq('>>> Error 切换到平衡电源计划失败')} }`
        );
      } else if (tid === 'pcie_aspm' || tid === 'usb_suspend' || tid === 'fast_startup') {
        logs.push(`>>> Error 性能设置值无效：${tid}`);
      }
    }
  }

  if (userBlocks.length > 0) {
    const res = await runPsReadOnly(userBlocks.map((x) => x.block).join('\n'), 30000);
    const userLogs = res.stdout.split(/\r?\n/).filter((l) => l.startsWith('>>>'));
    logs.push(...userLogs);
    const userOk = new Set(
      res.stdout
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith('>>> USER_OK '))
    );
    for (const block of userBlocks) if (userOk.has(block.marker)) changedActions.add(block.action.id);
    if (res.exitCode !== 0 && !userLogs.some((l) => l.startsWith('>>> Error'))) {
      const detail = res.stderr.trim().slice(0, 200);
      logs.push(`>>> Error 不需要管理员权限的操作出错，错误代码 ${res.exitCode}${detail ? `：${detail}` : ''}`);
    }
  }

  // 3. Merge all admin actions into ONE single UAC elevation
  if (adminSnippets.length > 0) {
    const mergedAdminPs = adminBatchPs(adminSnippets);
    onStep('admin');
    const elev = await runPsElevated(mergedAdminPs, 'isweep_exec', () => onStep('approved'));
    if (elev.uacCancelled) {
      // The backup must not claim changes that were never made: keep only what actually ran without
      // the prompt, judged by how each action was routed, not by a field the page sent.
      const kept = record.items.filter((i) => userActionIds.has(i.actionId));
      if (kept.length === 0) {
        fs.rmSync(snapDir, { recursive: true, force: true });
      } else {
        record.items = kept;
        record.summary = kept.map((i) => i.title).slice(0, 3).join(' · ') + (kept.length > 3 ? ` 等 ${kept.length} 项` : '');
        settleExecution(record, changedActions, userActionIds, adminActions, notNeededActions);
        writeRollbackScript(rollbackScriptPath, snapshotId, kept, executionTargets);
        writeSnapshotJson(snapJsonPath, { ...record, logs });
      }
      return {
        success: false,
        snapshotId: kept.length > 0 ? snapshotId : undefined,
        snapshotPath: kept.length > 0 ? snapJsonPath : undefined,
        uacCancelled: true,
        changed: changedActions.size > 0,
        logs,
        error: '未获得管理员授权，需要管理员权限的更改未应用。'
      };
    }
    // Diagnostic output is displayed but never parsed as an authoritative action error. In particular,
    // a same-user writer cannot forge a final failure after a trusted ELEVATED_EXIT=0.
    logs.push(...elev.logOutput.split(/\r?\n/).filter((l) => l.startsWith('>>>') || /Error|Exception|失败/.test(l)).map((l) => `[admin log] ${l}`));
    // The launcher reports the elevated process exit code. A log file is only diagnostic and must
    // never turn a failed or forged run into a successful state change.
    const confirmedAdminCount = confirmedPrefix(adminActions.length, elev.success, elev.failedActionIndex);
    for (const action of adminActions.slice(0, confirmedAdminCount)) changedActions.add(action.id);
    for (const key of sealedKeys) {
      const index = adminActions.findIndex((a) => a.kind === 'seal_target' && String(a.payload.targetKey || '') === key);
      if (index >= 0 && index < confirmedAdminCount) setBlocked(key, true);
    }
    if (!elev.success) {
      // With a trusted index, later steps were not run. Without one, any admin step may have run:
      // keep the whole admin batch rather than destroying the only rollback evidence.
      const failedIndex = elev.failedActionIndex;
      const unknownAdmin = failedIndex === undefined || failedIndex < 0 || failedIndex >= adminActions.length;
      const keepAdminCount = unknownAdmin ? adminActions.length : failedIndex + 1;
      const keepAdminIds = new Set(adminActions.slice(0, keepAdminCount).map((a) => a.id));
      const kept = record.items.filter((i) => userActionIds.has(i.actionId) || keepAdminIds.has(i.actionId));
      record.items = kept;
      record.summary = kept.map((i) => i.title).slice(0, 3).join(' · ') + (kept.length > 3 ? ` 等 ${kept.length} 项` : '');
      if (kept.length === 0) {
        fs.rmSync(snapDir, { recursive: true, force: true });
      } else {
        try {
          const uncertainAdmin = failedIndex !== undefined && failedIndex >= 0 && failedIndex < adminActions.length
            ? new Set([adminActions[failedIndex].id])
            : undefined;
          settleExecution(record, changedActions, userActionIds, adminActions, notNeededActions, unknownAdmin, uncertainAdmin);
          writeRollbackScript(rollbackScriptPath, snapshotId, kept, executionTargets);
          writeSnapshotJson(snapJsonPath, { ...record, logs });
        } catch {
          // The original backup remains available for diagnosis.
        }
      }
      return {
        success: false,
        snapshotId: kept.length > 0 ? snapshotId : undefined,
        snapshotPath: kept.length > 0 ? snapJsonPath : undefined,
        logs,
        changed: changedActions.size > 0,
        error: `需要管理员权限的操作出错，错误代码 ${elev.exitCode}`
      };
    }
  }

  onStep('done');
  settleExecution(record, changedActions, userActionIds, adminActions, notNeededActions);
  try {
    writeSnapshotJson(snapJsonPath, { ...record, logs });
  } catch {
    // The log is only for looking into problems; the backup itself is already on disk.
  }

  const failed = logs.filter((l) => l.startsWith('>>> Error'));
  return {
    success: failed.length === 0,
    snapshotId,
    snapshotPath: snapJsonPath,
    logs,
    changed: changedActions.size > 0,
    error: failed.length > 0 ? failed.map((l) => l.replace('>>> Error ', '')).join('；') : undefined
  };
}

function isEvidenceReport(report: unknown): report is SystemScanReport {
  if (!report || typeof report !== 'object') return false;
  const r = report as Record<string, unknown>;
  const arrays = ['processes', 'apps', 'discoveredApps', 'startup', 'disks', 'alerts', 'anomalies', 'sealedTargets', 'protectedItems', 'tunings'];
  if (r.startupRead !== true || arrays.some((key) => !Array.isArray(r[key])) || typeof r.timestamp !== 'string' || typeof r.scanDurationMs !== 'number' || !r.hardware || typeof r.hardware !== 'object' || Array.isArray(r.hardware)) return false;
  const h = r.hardware as Record<string, unknown>;
  const strings = ['cpuName', 'gpuName', 'displayMode', 'powerSchemeName', 'powerSchemeGuid'];
  const numbers = ['totalRamGb', 'freeRamGb', 'usedRamPct', 'cFreeGb', 'uptimeHours', 'processCount', 'handleCount', 'dpcPct', 'interruptPct', 'pcieAspmAc', 'usbSuspendAc', 'fastStartup', 'cTotalGb'];
  const booleans = ['isX3DCpu', 'isBalancedPlan', 'hasNvidiaVirtualAudio', 'animationsOn'];
  if (strings.some((key) => typeof h[key] !== 'string') || numbers.some((key) => typeof h[key] !== 'number' || !Number.isFinite(h[key] as number)) || booleans.some((key) => typeof h[key] !== 'boolean')) return false;
  const stringArray = (value: unknown) => Array.isArray(value) && value.every((entry) => typeof entry === 'string');
  const startupValid = (value: unknown) => {
    if (!value || typeof value !== 'object') return false;
    const item = value as Record<string, unknown>;
    return ['id', 'source', 'name', 'label', 'command', 'publisher', 'programKey'].every((key) => typeof item[key] === 'string') && ['enabled', 'requiresAdmin', 'locked', 'running', 'hasWindow'].every((key) => typeof item[key] === 'boolean') && typeof item.memMb === 'number' && Number.isFinite(item.memMb);
  };
  const processValid = (value: unknown) => {
    if (!value || typeof value !== 'object') return false;
    const process = value as Record<string, unknown>;
    return typeof process.name === 'string' && typeof process.label === 'string' && ['count', 'cpuPct', 'memMb', 'ioMbps'].every((key) => typeof process[key] === 'number' && Number.isFinite(process[key] as number)) && ['isSystem', 'whitelisted', 'isProtected'].every((key) => typeof process[key] === 'boolean') && [process.path, process.iconPath].every((path) => path === undefined || typeof path === 'string');
  };
  const targetValid = (value: unknown) => {
    if (!value || typeof value !== 'object') return false;
    const target = value as Record<string, unknown>;
    if (typeof target.key !== 'string' || typeof target.label !== 'string' || typeof target.category !== 'string' || typeof target.blocked !== 'boolean' || typeof target.isClean !== 'boolean' || typeof target.hasWindow !== 'boolean' || typeof target.runningCount !== 'number' || typeof target.memMb !== 'number' || !stringArray(target.processNames) || !stringArray(target.serviceNames) || !stringArray(target.activeServices)) return false;
    if (target.runningServices !== undefined && !stringArray(target.runningServices)) return false;
    if (target.notDisabledServices !== undefined && !stringArray(target.notDisabledServices)) return false;
    const entries = target.startupEntries;
    return entries === undefined || (Array.isArray(entries) && entries.every((entry) => {
      if (!entry || typeof entry !== 'object') return false;
      const item = entry as Record<string, unknown>;
      return typeof item.id === 'string' && typeof item.covered === 'boolean' && (item.enabled === undefined || typeof item.enabled === 'boolean');
    }));
  };
  return (r.startup as unknown[]).every(startupValid) && (r.processes as unknown[]).every(processValid) && (r.sealedTargets as unknown[]).every(targetValid);
}

function failedByEvidence(item: SnapshotItemRecord, report: SystemScanReport): boolean {
  // Execution labels alone do not prove the current state; only this fresh report sets item.failed.
  if (item.kind === 'set_startup') {
    if (typeof item.payload.enable !== 'boolean' || typeof item.payload.startupId !== 'string') return true;
    const current = report.startup.find((s) => s.id === item.payload.startupId);
    const expected = item.payload.enable;
    if (!current) return expected;
    return typeof current.enabled !== 'boolean' || current.enabled !== expected;
  }
  if (item.kind === 'kill_process') {
    const name = String(item.payload.processName || '').toLowerCase();
    const path = String(item.payload.processPath || '').toLowerCase();
    return !name || report.processes.some((p) => p.name.toLowerCase() === name && (!path || (p.path || p.iconPath || '').toLowerCase() === path));
  }
  if (item.kind === 'seal_target') {
    const key = String(item.payload.targetKey || '');
    const target = report.sealedTargets.find((t) => t.key === key);
    if (!target?.blocked) return true;
    const coveredLeft = (target.startupEntries ?? []).some((entry) => entry.covered && report.startup.some((s) => s.id === entry.id && s.enabled));
    const before = item.prevState?.before as { blocked?: unknown } | undefined;
    const priorBlocked = before && typeof before.blocked === 'boolean' ? before.blocked : undefined;
    const serviceRunningLeft = (target.runningServices?.length ?? 0) > 0 || (target.runningServices === undefined && target.serviceNames.some((name) => report.startup.some((s) => s.source === 'service' && s.name === name && s.running)));
    const notClean = !target.isClean || target.hasWindow || serviceRunningLeft;
    return coveredLeft || (notClean && priorBlocked !== false);
  }
  if (item.kind === 'set_tuning') {
    const id = String(item.payload.tuningId || '');
    const value = Number(item.payload.value);
    if (id === 'x3d_balanced_lock') return report.hardware.powerSchemeGuid.toLowerCase() !== BALANCED_PLAN_GUID;
    if (id === 'pcie_aspm') return !Number.isInteger(value) || value < 0 || value > 2 || report.hardware.pcieAspmAc !== value;
    if (id === 'usb_suspend' || id === 'fast_startup') {
      return (value !== 0 && value !== 1) || (id === 'usb_suspend' ? report.hardware.usbSuspendAc : report.hardware.fastStartup) !== value;
    }
    return true;
  }
  return item.kind !== 'clean_cache';
}

/** Mark only failures proven by a fresh main-process report; renderer-supplied ids are not trusted. */
export function markFailedFromReport(snapshotId: string, report: SystemScanReport | undefined): boolean {
  if (!isSnapshotId(snapshotId) || !isEvidenceReport(report) || !snapshotsDirUsable() || !snapshotFileUsable(snapshotId)) return false;
  const file = path.join(getSnapshotsDir(), snapshotId, 'snapshot.json');
  try {
    const record = JSON.parse(fs.readFileSync(file, 'utf8')) as SnapshotRecord;
    if (!record || record.id !== snapshotId || !Array.isArray(record.items) || record.items.length === 0) return false;
    if (record.restored !== undefined && typeof record.restored !== 'boolean') return false;
    const items = Array.from(record.items);
    if (items.some((item) => !item || typeof item !== 'object' || typeof item.actionId !== 'string' || !item.actionId || typeof item.kind !== 'string' || !item.kind || !item.payload || typeof item.payload !== 'object' || Array.isArray(item.payload) || (item.restored !== undefined && typeof item.restored !== 'boolean') || (item.failed !== undefined && typeof item.failed !== 'boolean') || (item.execution !== undefined && !['confirmed', 'not_needed', 'failed', 'unknown'].includes(item.execution)) || (item.rollbackStatus !== undefined && !['pending', 'confirmed', 'not_attempted', 'failed', 'unknown'].includes(item.rollbackStatus)) || (item.rollbackAttemptId !== undefined && typeof item.rollbackAttemptId !== 'string'))) return false;
    if (record.restored) return true;
    const conflicts = conflictingActionIds(items);
    let changed = false;
    for (const item of items) {
      if (item.restored || item.failed) continue;
      if (conflicts.has(item.actionId) || failedByEvidence(item, report)) {
        item.failed = true;
        changed = true;
      }
    }
    if (!changed) return true;
    writeSnapshotJson(file, record);
    return true;
  } catch {
    return false;
  }
}

function asSnapshotRecord(value: unknown, snapshotId: string): SnapshotRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (
    record.id !== snapshotId ||
    typeof record.timestamp !== 'string' ||
    Number.isNaN(Date.parse(record.timestamp)) ||
    typeof record.summary !== 'string' ||
    !Array.isArray(record.items) ||
    record.items.length === 0
  ) {
    return null;
  }
  if (record.restored !== undefined && typeof record.restored !== 'boolean') return null;
  for (const item of record.items) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.actionId !== 'string' ||
      !candidate.actionId ||
      typeof candidate.kind !== 'string' ||
      !candidate.kind ||
      typeof candidate.title !== 'string' ||
      typeof candidate.reversible !== 'boolean' ||
      !candidate.payload ||
      typeof candidate.payload !== 'object' ||
      Array.isArray(candidate.payload) ||
      (candidate.restored !== undefined && typeof candidate.restored !== 'boolean') ||
      (candidate.failed !== undefined && typeof candidate.failed !== 'boolean') ||
      (candidate.execution !== undefined && !['confirmed', 'not_needed', 'failed', 'unknown'].includes(candidate.execution as string)) ||
      (candidate.rollbackStatus !== undefined && !['pending', 'confirmed', 'not_attempted', 'failed', 'unknown'].includes(candidate.rollbackStatus as string)) ||
      (candidate.rollbackAttemptId !== undefined && typeof candidate.rollbackAttemptId !== 'string')
    ) {
      return null;
    }
    if (candidate.rollbackStatus !== undefined && ((candidate.rollbackStatus === 'confirmed') !== (candidate.restored === true))) return null;
    const payload = candidate.payload as Record<string, unknown>;
    if (!['seal_target', 'set_startup', 'set_tuning', 'kill_process', 'clean_cache'].includes(candidate.kind as string)) return null;
    if (candidate.reversible && !['seal_target', 'set_startup', 'set_tuning'].includes(candidate.kind as string)) return null;
    if (candidate.reversible && (!candidate.prevState || typeof candidate.prevState !== 'object' || Array.isArray(candidate.prevState))) return null;
    if (candidate.kind === 'seal_target' && (typeof payload.targetKey !== 'string' || !payload.targetKey)) return null;
    if (candidate.kind === 'kill_process' && (typeof payload.processName !== 'string' || !payload.processName)) return null;
    if (candidate.kind === 'set_tuning' && (typeof payload.tuningId !== 'string' || typeof payload.value !== 'number' || !Number.isFinite(payload.value))) return null;
    if (candidate.kind === 'set_startup') {
      if (typeof payload.startupId !== 'string' || !payload.startupId || typeof payload.enable !== 'boolean') return null;
      if (candidate.reversible) {
        const before = (candidate.prevState as Record<string, unknown>).item as Record<string, unknown> | undefined;
        if (!before || typeof before.id !== 'string' || typeof before.source !== 'string' || typeof before.name !== 'string' || typeof before.command !== 'string' || typeof before.programKey !== 'string' || typeof before.enabled !== 'boolean') return null;
      }
    }
  }
  if (record.restored !== undefined) {
    const restored = record.items.every((item) => !item.reversible || item.restored === true);
    if (record.restored !== restored) return null;
  }
  return value as SnapshotRecord;
}

export function listSnapshots(): SnapshotRecord[] {
  if (!snapshotsDirUsable()) return [];
  const dir = snapshotsPath();
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
  const out: SnapshotRecord[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || !SNAPSHOT_ID_RE.test(entry.name) || !snapshotFileUsable(entry.name)) continue;
    try {
      const jsonPath = path.join(dir, entry.name, 'snapshot.json');
      const record = asSnapshotRecord(JSON.parse(fs.readFileSync(jsonPath, 'utf8')), entry.name);
      if (record) out.push(record);
    } catch {
      // Corrupt snapshots are reported by invalidSnapshots at fail-closed entry points.
    }
  }
  return out.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
}

/** Read-only fail-closed inventory of damaged legal snapshot IDs; never repairs or removes them. */
export function invalidSnapshots(): string[] {
  const dir = snapshotsPath();
  let entries: fs.Dirent[];
  try {
    if (pathHasLink(dir)) throw new Error('备份目录包含链接');
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error(`无法读取备份目录：${e instanceof Error ? e.message : String(e)}`);
  }
  const invalid: string[] = [];
  for (const entry of entries) {
    if (!SNAPSHOT_ID_RE.test(entry.name)) continue;
    const snapshotDir = path.join(dir, entry.name);
    const jsonPath = path.join(snapshotDir, 'snapshot.json');
    try {
      if (pathHasLink(snapshotDir) || pathHasLink(jsonPath)) throw new Error('快照路径包含链接');
      if (!fs.lstatSync(snapshotDir).isDirectory() || !fs.lstatSync(jsonPath).isFile()) throw new Error('快照文件无效');
      if (!asSnapshotRecord(JSON.parse(fs.readFileSync(jsonPath, 'utf8')), entry.name)) throw new Error('快照格式无效');
    } catch {
      invalid.push(entry.name);
    }
  }
  return invalid.sort();
}

/** Lists every journal without parsing or reconciling it; damaged and linked journals stay visible. */
export function pendingRollbackJournals(): string[] {
  const dir = snapshotsPath();
  let entries: fs.Dirent[];
  try {
    if (pathHasLink(dir)) throw new Error('备份目录包含链接');
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw new Error(`无法读取备份目录：${e instanceof Error ? e.message : String(e)}`);
  }
  const pending: string[] = [];
  for (const entry of entries) {
    if (!SNAPSHOT_ID_RE.test(entry.name)) continue;
    try {
      // lstat deliberately includes malformed files, directory links, and dangling journal links.
      fs.lstatSync(path.join(dir, entry.name, 'rollback-journal.json'));
      pending.push(entry.name);
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (code === 'ENOENT' || code === 'ENOTDIR') continue;
      throw new Error(`无法读取恢复日志：${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return pending.sort();
}

/** A snapshots directory that is a link redirects every backup read and write somewhere else. */
function snapshotFileUsable(snapshotId: string): boolean {
  const dir = path.join(snapshotsPath(), snapshotId);
  const file = path.join(dir, 'snapshot.json');
  try {
    if (pathHasLink(dir) || pathHasLink(file)) return false;
    return fs.lstatSync(dir).isDirectory() && fs.lstatSync(file).isFile();
  } catch {
    return false;
  }
}

function snapshotsDirUsable(): boolean {
  const dir = snapshotsPath();
  try {
    // Check every existing component before getSnapshotsDir creates anything. An ancestor junction
    // can redirect the whole backup tree even when the final snapshots folder itself is not a link.
    if (pathHasLink(dir)) return false;
    const st = fs.lstatSync(dir);
    return st.isDirectory() && !st.isSymbolicLink();
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return true;
    return false;
  }
}

/** The names the home page knows a restored program by. */
function restoredKeys(it: SnapshotItemRecord, targets?: TargetMap): string[] {
  if (it.kind === 'seal_target') {
    const key = String(it.payload.targetKey || '');
    const folder = (targets?.get(key) ?? snapshotTarget(it))?.folder;
    return [`builtin:${key}`, ...(folder ? [folder.toLowerCase()] : [])];
  }
  const item = it.kind === 'set_startup' ? (it.prevState as { item?: StartupItem } | undefined)?.item : undefined;
  return item?.enabled ? [item.programKey || item.id.toLowerCase()] : [];
}

function rollbackResources(item: SnapshotItemRecord): string[] {
  if (item.kind === 'set_startup') {
    const before = (item.prevState as { item?: StartupItem } | undefined)?.item;
    if (!before) return [];
    const ref = startupRef(before);
    if (ref) return [`ref:${startupRefKey(ref).toLowerCase()}`];
    if (before.source === 'service') return [`service:${before.name.toLowerCase()}`];
    if (before.source === 'task') return [`task:${before.name.toLowerCase()}`];
    if (before.source === 'store') return [`uwp:${`${STORE_ROOT}\\${before.name}`.toLowerCase()}`];
    return [];
  }
  if (item.kind !== 'seal_target' || !item.prevState || typeof item.prevState !== 'object' || Array.isArray(item.prevState)) return [];
  const sections = item.prevState as Record<string, unknown>;
  const resources: string[] = [];
  const add = (section: string, prefix: string, transform: (key: string) => string = (key) => key) => {
    const value = sections[section];
    if (!value || typeof value !== 'object' || Array.isArray(value)) return;
    for (const key of Object.keys(value)) resources.push(`${prefix}:${transform(key).toLowerCase()}`);
  };
  add('services', 'service');
  add('tasks', 'task');
  add('uwp', 'uwp');
  add('startupApproved', 'ref', (key) => `HKCU:Run:${key}`);
  add('startupRefs', 'ref');
  return resources;
}

function conflictingActionIds(items: SnapshotItemRecord[]): Set<string> {
  const conflicts = new Set<string>();
  const eligible = items.filter((item) => !item.restored && !item.failed && (item.execution === undefined || item.execution === 'confirmed' || item.execution === 'not_needed'));
  const startupGroups = new Map<string, SnapshotItemRecord[]>();
  const tuningGroups = new Map<string, SnapshotItemRecord[]>();
  for (const item of eligible) {
    if (item.kind === 'set_startup') {
      const id = String(item.payload.startupId || '');
      startupGroups.set(id, [...(startupGroups.get(id) ?? []), item]);
    } else if (item.kind === 'set_tuning') {
      const id = String(item.payload.tuningId || '');
      tuningGroups.set(id, [...(tuningGroups.get(id) ?? []), item]);
    }
  }
  for (const group of [...startupGroups.values(), ...tuningGroups.values()]) {
    const values = new Set(group.map((item) => String(item.payload.enable ?? item.payload.value)));
    if (values.size > 1) for (const item of group) conflicts.add(item.actionId);
  }
  for (const seal of eligible) {
    if (seal.kind !== 'seal_target') continue;
    const before = seal.prevState?.before as { startupIds?: unknown; startup?: unknown } | undefined;
    const ids = new Set<string>(
      Array.isArray(before?.startupIds)
        ? before.startupIds.filter((id): id is string => typeof id === 'string')
        : Array.isArray(before?.startup)
          ? before.startup.flatMap((entry) => {
              if (!entry || typeof entry !== 'object' || typeof (entry as { id?: unknown }).id !== 'string') return [];
              return [(entry as { id: string }).id];
            })
          : []
    );
    for (const item of eligible) {
      if (item.kind === 'set_startup' && item.payload.enable === true && ids.has(String(item.payload.startupId || ''))) {
        conflicts.add(seal.actionId);
        conflicts.add(item.actionId);
      }
    }
  }
  return conflicts;
}

function hasRollbackConflict(items: SnapshotItemRecord[]): boolean {
  const seen = new Map<string, SnapshotItemRecord>();
  let wildcardTask = false;
  let startupTask = false;
  for (const item of items) {
    if (item.kind === 'set_startup') {
      const before = (item.prevState as { item?: StartupItem } | undefined)?.item;
      if (before?.source === 'task') startupTask = true;
    }
    if (item.kind === 'seal_target' && item.prevState && typeof item.prevState === 'object' && !Array.isArray(item.prevState)) {
      const tasks = (item.prevState as { tasks?: unknown }).tasks;
      if (tasks && typeof tasks === 'object' && !Array.isArray(tasks) && Object.keys(tasks).some(hasTaskWildcard)) wildcardTask = true;
    }
    for (const resource of rollbackResources(item)) {
      const prior = seen.get(resource);
      if (prior && prior !== item) return true;
      seen.set(resource, item);
    }
  }
  return wildcardTask && startupTask;
}

interface Undo {
  path: string;
  record: SnapshotRecord;
  items: SnapshotItemRecord[];
  /** Carried config has not passed fresh-evidence verification and must not be applied yet. */
  journalUnverified?: boolean;
}

/** The changes of one backup that can still be undone, or why there are none. */
async function loadUndo(snapshotId: string, actionIds?: string[]): Promise<Undo | string> {
  if (typeof snapshotId !== 'string' || !SNAPSHOT_ID_RE.test(snapshotId)) return '无效的备份编号';
  if (actionIds !== undefined && (!Array.isArray(actionIds) || actionIds.some((id) => typeof id !== 'string' || !id))) return '无效的操作编号';
  if (!snapshotsDirUsable()) return '备份目录无效';
  const recovered = await reconcileRollbackJournal(snapshotId, verifyRollbackJournal);
  if (recovered.status === 'error') return `恢复记录无效，已中止恢复：${recovered.error || '未知错误'}`;
  const reconciled = recovered.status === 'reconciled';
  // unverified deliberately continues to the normal fresh-evidence, confirmed retry path. The old
  // journal remains untouched until a new attempt atomically replaces it with its own done journal.
  const snapDir = path.join(getSnapshotsDir(), snapshotId);
  const snapJsonPath = path.join(snapDir, 'snapshot.json');
  if (pathHasLink(snapDir) || pathHasLink(snapJsonPath)) return '备份目录无效';
  if (!fs.existsSync(snapJsonPath)) return '找不到对应的备份文件';
  try {
    if (!fs.lstatSync(snapJsonPath).isFile()) return '备份文件已损坏';
  } catch {
    return '找不到对应的备份文件';
  }
  let record: SnapshotRecord;
  try {
    const parsed = JSON.parse(fs.readFileSync(snapJsonPath, 'utf8')) as unknown;
    if (!parsed || typeof parsed !== 'object' || !('items' in parsed) || !Array.isArray(parsed.items)) return '备份文件已损坏';
    record = parsed as SnapshotRecord;
    if (
      typeof record.id !== 'string' ||
      record.id !== snapshotId ||
      typeof record.timestamp !== 'string' ||
      Number.isNaN(Date.parse(record.timestamp)) ||
      typeof record.summary !== 'string'
    ) {
      return '备份文件已损坏';
    }
  } catch {
    return '备份文件已损坏';
  }
  const ids = actionIds === undefined ? undefined : [...actionIds];
  const items = record.items.filter(
    (it) =>
      it &&
      typeof it === 'object' &&
      typeof it.actionId === 'string' &&
      typeof it.kind === 'string' &&
      typeof it.title === 'string' &&
      it.payload &&
      typeof it.payload === 'object' &&
      it.reversible &&
      ['seal_target', 'set_startup', 'set_tuning'].includes(it.kind) &&
      it.rollbackStatus !== 'confirmed' &&
      !it.restored &&
      !record.restored &&
      (!ids || ids.includes(it.actionId))
  );
  // An unverified journal still needs a no-done attempt to carry and replay its earlier config,
  // even when every done item was already filtered out as restored.
  if (items.length === 0 && !reconciled && recovered.status !== 'unverified') return '该备份中没有可撤销的系统设置（已清理的文件无法恢复）';
  return { path: snapJsonPath, record, items, journalUnverified: recovered.status === 'unverified' };
}

async function verifyRollbackJournal(
  record: SnapshotRecord,
  journal: RollbackJournal,
  attemptByActionId: ReadonlyMap<string, string>,
  compatible: (actionId: string, attemptId: string) => boolean
): Promise<boolean> {
  const items = record.items.filter((item) => attemptByActionId.has(item.actionId));
  if (items.length !== attemptByActionId.size || items.some((item) => !compatible(item.actionId, item.rollbackAttemptId ?? ''))) return false;

  const startupItems = items.filter((item) => item.kind === 'set_startup');
  const sealItems = items.filter((item) => item.kind === 'seal_target');
  // Unconfirmed non-startup items still need the normal script retry. Once the snapshot itself is
  // confirmed and the config exactly matches the done items, only metadata/config completion remains;
  // this path never guesses a previous system state or executes another script.
  if (items.some((item) => item.kind !== 'set_startup' && !(item.restored && item.rollbackStatus === 'confirmed'))) return false;
  const evidence = startupItems.length > 0 || sealItems.length > 0 ? await evidenceForUndo(items) : undefined;
  const rollbackTargets = new Map<string, SealedTargetDef>();
  if (evidence) {
    for (const item of sealItems) {
      const key = String(item.payload.targetKey || '');
      const def = builtInTarget(key) ?? targetFromEvidence(key, evidence);
      if (def) rollbackTargets.set(key, def);
    }
  }
  if (sealItems.some((item) => !rollbackTargets.has(String(item.payload.targetKey || '')))) return false;
  const expectedBlocked = new Map<string, boolean>();
  for (const item of sealItems) expectedBlocked.set(String(item.payload.targetKey || ''), false);
  const expectedKept = [...new Set(items.flatMap((item) => restoredKeys(item, rollbackTargets)))];
  const actual = mergedRollbackConfig(journal);
  for (const attempt of [...(journal.carried ?? []), journal]) {
    if (new Set(attempt.keptKeys).size !== attempt.keptKeys.length) return false;
  }
  if (
    actual.blocked.length !== expectedBlocked.size ||
    actual.blocked.some((update) => expectedBlocked.get(update.key) !== update.blocked) ||
    expectedKept.length !== actual.keptKeys.length ||
    expectedKept.some((key) => !actual.keptKeys.includes(key))
  ) {
    return false;
  }
  const tuningItems = items.filter((item) => item.kind === 'set_tuning');
  if (tuningItems.length > 0) {
    const current = await capturePrevStates(tuningItems.map((item) => ({
      id: item.actionId,
      kind: 'set_tuning',
      title: item.title,
      impactNote: '',
      rollbackNote: '',
      requiresAdmin: true,
      payload: { tuningId: String(item.payload.tuningId || ''), value: Number(item.payload.value) }
    })));
    for (const item of tuningItems) {
      const tid = String(item.payload.tuningId || '');
      const captured = current.get(item.actionId);
      if (tid === 'x3d_balanced_lock') {
        const expected = item.prevState?.previousSchemeGuid;
        if (typeof expected !== 'string' || String(captured?.previousSchemeGuid || '').toLowerCase() !== expected.toLowerCase()) return false;
      } else if (typeof item.prevState?.previousValue !== 'number' || captured?.previousValue !== item.prevState.previousValue) return false;
    }
  }
  if (startupItems.length === 0) return true;
  if (!evidence) return false;
  for (const item of startupItems) {
    const before = (item.prevState as { item?: StartupItem } | undefined)?.item;
    if (!before || typeof before.id !== 'string' || typeof before.source !== 'string' || typeof before.name !== 'string' || typeof before.command !== 'string' || typeof before.programKey !== 'string' || typeof before.enabled !== 'boolean') return false;
    const current = evidence.startup.find((candidate) =>
      candidate.id === before.id && candidate.source === before.source && candidate.name === before.name && candidate.command === before.command && candidate.programKey === before.programKey
    );
    if (!current || current.enabled !== before.enabled) return false;
    if (startupRef(before) || startupRef(current)) {
      if (typeof before.approvedHex !== 'string' || typeof current.approvedHex !== 'string') return false;
      if (before.approvedHex.toLowerCase() !== current.approvedHex.toLowerCase()) return false;
    } else if (before.source === 'service') {
      const original = normalizeStartMode(before.serviceStartMode);
      if (!original || normalizeStartMode(current.serviceStartMode) !== original) return false;
    } else if (before.source === 'store') {
      if (typeof before.storeState !== 'number' || before.storeState !== current.storeState) return false;
    } else if (before.source !== 'task') return false;
  }
  return true;
}

async function evidenceForUndo(items: SnapshotItemRecord[], provided?: ExecuteContext): Promise<ExecuteContext | undefined> {
  if (provided) return provided;
  const managedServices = new Set<string>();
  for (const item of items) {
    if (item.kind === 'set_startup') {
      const before = (item.prevState as { item?: StartupItem } | undefined)?.item;
      if (before?.source === 'service' && typeof before.name === 'string') managedServices.add(before.name);
    }
    const services = (item.prevState as { services?: unknown } | undefined)?.services;
    if (services && typeof services === 'object' && !Array.isArray(services)) {
      for (const name of Object.keys(services)) managedServices.add(name);
    }
  }
  try {
    // Restoration without a current report still gets fresh, read-only evidence. Names from the
    // snapshot only broaden this read; discovery and the program key decide what may be changed.
    const inventory = await runInventory([...managedServices]);
    if (!inventory.ok) return undefined;
    return {
      // Suggestion preferences must not prevent restoration; system/protected exclusions still apply.
      apps: discoverApps([], inventory.startup, 1, new Set(), inventory.trayPaths, true),
      startup: inventory.startup
    };
  } catch {
    return undefined;
  }
}

/**
 * Undoes everything given under one administrator prompt at most. What needs no administrator is
 * put back first and recorded as such, even when the prompt is then declined.
 */
async function undo(undos: Undo[], provided?: ExecuteContext): Promise<ExecuteResult> {
  // Newest first, so where two backups touched the same setting the oldest state is what remains.
  const ordered = [...undos].sort((a, b) => b.record.timestamp.localeCompare(a.record.timestamp));
  const targetItems = ordered.flatMap((u) => u.items);
  if (ordered.some((u) => u.journalUnverified && u.items.length === 0)) {
    return { success: false, logs: [], error: '恢复证据不足，未执行新尝试，已有日志保留。' };
  }
  if (hasRollbackConflict(targetItems)) {
    // Overlapping entries must be restored newest-first with fresh evidence after every step.
    // Batching user and admin blocks separately could otherwise undo them in the wrong order.
    const logs: string[] = [];
    let error: string | undefined;
    let cancelled = false;
    let success = true;
    outer: for (const u of ordered) {
      for (const item of u.items) {
        const res = await undo([{ ...u, items: [item] }], undefined);
        logs.push(...res.logs);
        if (res.uacCancelled) {
          cancelled = true;
          error = res.error;
          break outer;
        }
        if (!res.success) {
          success = false;
          error = res.error || '部分更改未能撤销。';
          break outer;
        }
      }
    }
    return { success: success && !cancelled, logs, uacCancelled: cancelled || undefined, error };
  }
  const sealItems = targetItems.filter((item) => item.kind === 'seal_target');
  // Startup and seal rollback commands need current evidence too: an edited backup must not be able
  // to name an arbitrary service or target to change. Built-in definitions are reviewed in code,
  // but still require a successful current inventory rather than trusting the snapshot alone.
  const needsStartupEvidence = targetItems.some((item) => item.kind === 'set_startup');
  const evidence = sealItems.length > 0 || needsStartupEvidence ? await evidenceForUndo(targetItems, provided) : provided;
  const rollbackTargets = new Map<string, SealedTargetDef>();
  if (evidence) {
    for (const item of sealItems) {
      const key = String(item.payload.targetKey || '');
      const def = builtInTarget(key) ?? targetFromEvidence(key, evidence);
      if (def) rollbackTargets.set(key, def);
    }
  }
  const missingEvidence = sealItems
    .filter((item) => {
      const key = String(item.payload.targetKey || '');
      return builtInTarget(key) ? !evidence : !rollbackTargets.has(key);
    })
    .map((item) => `找不到 ${item.title} 的当前安装证据，未撤销`);

  // A startup item may only be restored when a current scan still shows that exact entry; routing
  // follows the current entry's privileges, not a field a damaged record could edit.
  const startupMatch = (item: SnapshotItemRecord): StartupItem | undefined => {
    if (item.kind !== 'set_startup' || typeof item.payload.enable !== 'boolean') return undefined;
    const before = (item.prevState as { item?: StartupItem } | undefined)?.item;
    if (
      !before ||
      typeof before.id !== 'string' ||
      !before.id ||
      typeof before.command !== 'string' ||
      typeof before.programKey !== 'string' ||
      typeof before.enabled !== 'boolean' ||
      !evidence
    ) {
      return undefined;
    }
    const current = evidence.startup.find(
      (s) =>
        s.id === before.id &&
        s.source === before.source &&
        s.name === before.name &&
        s.command === before.command &&
        s.programKey === before.programKey
    );
    if (!current) return undefined;
    const enable = item.payload.enable;
    // The snapshot describes the state before the action. The current entry must still be in the
    // state that action produced; a later manual change makes restoration unsafe to guess.
    if (startupRef(current)) {
      const expectedHex = enable ? APPROVED_ON_HEX : APPROVED_OFF_HEX;
      if (current.enabled !== enable || current.approvedHex?.toLowerCase() !== expectedHex) return undefined;
    } else if (current.source === 'task') {
      if (current.enabled !== enable) return undefined;
    } else if (current.source === 'service') {
      const original = normalizeStartMode(before.serviceStartMode);
      if (!original) return undefined;
      const expected = enable ? (original === 'Boot' || original === 'System' ? original : 'Automatic') : 'Manual';
      if (normalizeStartMode(current.serviceStartMode) !== expected) return undefined;
    } else if (current.source === 'store') {
      if (current.storeState !== (enable ? 2 : 1)) return undefined;
    } else {
      return undefined;
    }
    return current;
  };
  const unverifiable = targetItems.filter((item) => item.kind === 'set_startup' && !startupMatch(item));
  const actionable = targetItems.filter((item) => {
    if (item.kind === 'set_startup') return Boolean(startupMatch(item));
    if (item.kind === 'seal_target') return rollbackTargets.has(String(item.payload.targetKey || ''));
    return true;
  });
  const unverifiableErrors = unverifiable.map((item) => `找不到 ${item.title} 的当前启动项证据，未撤销`);

  // Per-user startup switches are restored without elevation; everything else shares one prompt.
  const isUserLevel = (it: SnapshotItemRecord) => {
    if (it.kind !== 'set_startup') return false;
    const current = startupMatch(it);
    return Boolean(current && !current.requiresAdmin);
  };
  const wrap = (it: SnapshotItemRecord, block: string, marker: string) =>
    `try {\n$ErrorActionPreference = 'Stop'\n${block}\nWrite-Output ${psq(marker)}\n} catch { Write-Output (${psq(`>>> Error 撤销 ${it.title}: `)} + $_.Exception.Message) }`;
  type RollbackBlock = { it: SnapshotItemRecord; block: string; marker: string };
  const blocksFor = (items: SnapshotItemRecord[], prefix: string): RollbackBlock[] =>
    items
      .map((it, index) => {
        const block = buildRollbackPsForItem(it, rollbackTargets, it.kind === 'set_startup' ? startupMatch(it) : undefined);
        if (!block) return null;
        const marker = `>>> OK ${prefix}${index}`;
        return { it, block: wrap(it, block, marker), marker };
      })
      .filter((x): x is RollbackBlock => Boolean(x));
  const okMarkers = (output: string) =>
    new Set(
      output
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter((line) => line.startsWith('>>> OK '))
    );
  const errorLines = (output: string) => output.split(/\r?\n/).filter((line) => line.startsWith('>>> Error'));
  const userBlocks = blocksFor(actionable.filter(isUserLevel), 'U');
  const adminBlocks = blocksFor(actionable.filter((it) => !isUserLevel(it)), 'A');
  const executable = [...userBlocks, ...adminBlocks].map((block) => block.it);
  if (ordered.some((u) => u.journalUnverified && !u.items.some((item) => executable.includes(item)))) {
    const detail = [...missingEvidence, ...unverifiableErrors].join('；');
    return { success: false, logs: [], error: `恢复证据不足，未执行新尝试，已有日志保留。${detail}` };
  }
  const attemptId = randomUUID();
  const pending = ordered
    .map((u) => ({ u, items: u.items.filter((item) => executable.includes(item)) }))
    .filter((entry) => entry.items.length > 0);
  for (const entry of pending) {
    for (const item of entry.items) {
      item.rollbackStatus = 'pending';
      item.rollbackAttemptId = attemptId;
    }
  }
  const writtenPending: typeof pending = [];
  try {
    for (const entry of pending) {
      writeSnapshotJson(entry.u.path, entry.u.record);
      writtenPending.push(entry);
    }
  } catch (e) {
    for (const entry of writtenPending) {
      for (const item of entry.items) item.rollbackStatus = 'not_attempted';
      try { writeSnapshotJson(entry.u.path, entry.u.record); } catch { /* preserve the original pending record */ }
    }
    return { success: false, logs: [], error: `无法记录恢复意图，未执行任何恢复脚本：${e instanceof Error ? e.message : String(e)}` };
  }
  let userDone: RollbackBlock[] = [];
  let userErrors: string[] = [];
  if (userBlocks.length > 0) {
    try {
      const res = await runPsReadOnly(userBlocks.map((x) => x.block).join('\n'), 30000);
      const ok = okMarkers(res.stdout);
      userDone = userBlocks.filter((x) => ok.has(x.marker));
      userErrors = errorLines(res.stdout);
    } catch (e) {
      userErrors = [`>>> Error ${e instanceof Error ? e.message : String(e)}`];
    }
  }
  const elev: { success: boolean; uacCancelled: boolean; exitCode: number; logOutput: string; failedActionIndex?: number } = await (async () => {
    try {
      return adminBlocks.length > 0
        ? await runPsElevated(adminBatchPs(adminBlocks.map((x) => x.block)), 'isweep_rollback')
        : { success: true, uacCancelled: false, exitCode: 0, logOutput: '' };
    } catch (e) {
      return { success: false, uacCancelled: false, exitCode: -1, logOutput: `>>> Error ${e instanceof Error ? e.message : String(e)}` };
    }
  })();
  // The elevated log is diagnostic only. Indexed exit codes confirm the successful prefix; markers
  // in a user-writable file are never used to claim that an individual admin item was restored.
  const adminErrors = elev.success ? [] : errorLines(elev.logOutput);
  const confirmedAdminCount = confirmedPrefix(adminBlocks.length, elev.success, elev.failedActionIndex);
  const adminDone = elev.uacCancelled ? [] : adminBlocks.slice(0, confirmedAdminCount);
  const done = [...userDone, ...adminDone].map((x) => x.it);
  const doneSet = new Set(done);
  const notAttempted = new Set<SnapshotItemRecord>();
  if (elev.uacCancelled) {
    for (const block of adminBlocks) if (!doneSet.has(block.it)) notAttempted.add(block.it);
  } else if (!elev.success && elev.failedActionIndex !== undefined && elev.failedActionIndex >= 0 && elev.failedActionIndex < adminBlocks.length) {
    const index = elev.failedActionIndex;
    // The indexed item may have partially written before failing; only its successors are known unrun.
    for (const block of adminBlocks.slice(index + 1)) notAttempted.add(block.it);
  }
  for (const block of [...userBlocks, ...adminBlocks]) {
    const item = block.it;
    item.rollbackAttemptId = attemptId;
    if (doneSet.has(item)) {
      item.restored = true;
      item.rollbackStatus = 'confirmed';
    } else if (notAttempted.has(item)) item.rollbackStatus = 'not_attempted';
    else item.rollbackStatus = 'unknown';
  }
  for (const u of ordered) {
    if (u.items.some((item) => executable.includes(item))) u.record.restored = u.record.items.every((item) => !item.reversible || item.restored);
  }
  const journals: { u: Undo; value: RollbackJournal; written: boolean }[] = [];
  for (const u of ordered) {
    const items = u.items.filter((item) => doneSet.has(item));
    const oldJournal = path.join(path.dirname(u.path), 'rollback-journal.json');
    if (items.length === 0 && !fs.existsSync(oldJournal)) continue;
    const blocked = new Map<string, boolean>();
    for (const item of items) if (item.kind === 'seal_target') blocked.set(String(item.payload.targetKey || ''), false);
    journals.push({
      u,
      written: false,
      value: {
        snapshotId: u.record.id,
        attemptId,
        doneActionIds: items.map((item) => item.actionId),
        blocked: [...blocked].map(([key, value]) => ({ key, blocked: value })),
        keptKeys: [...new Set(items.flatMap((item) => restoredKeys(item, rollbackTargets)))]
      }
    });
  }
  try {
    for (const journal of journals) {
      journal.value = writeRollbackJournal(journal.value);
      journal.written = true;
    }
  } catch (e) {
    return { success: false, uacCancelled: elev.uacCancelled || undefined, logs: done.map((item) => `已撤销: ${item.title}`), error: `恢复结果日志提交失败，请人工核对后重试：${e instanceof Error ? e.message : String(e)}` };
  }
  try {
    for (const u of ordered) if (u.items.some((item) => executable.includes(item))) writeSnapshotJson(u.path, u.record);
  } catch (e) {
    const durable = journals.some((journal) => journal.written);
    return {
      success: false,
      uacCancelled: elev.uacCancelled || undefined,
      logs: done.map((item) => `已撤销: ${item.title}`),
      error: durable
        ? `恢复结果已写入日志，但快照提交失败；请在更改记录中重试恢复以完成确认：${e instanceof Error ? e.message : String(e)}`
        : `恢复结果不确定，快照提交失败且没有可信完成日志；请人工核对后重试：${e instanceof Error ? e.message : String(e)}`
    };
  }
  let incomplete = false;
  for (const journal of journals) {
    if (!journal.written) continue;
    const preserve = Boolean(journal.u.journalUnverified && (journal.value.carried?.length ?? 0) > 0);
    try {
      const config = preserve
        ? { blocked: journal.value.blocked, keptKeys: journal.value.keptKeys }
        : mergedRollbackConfig(journal.value);
      for (const update of config.blocked) setBlocked(update.key, update.blocked);
      if (config.keptKeys.length > 0) setKept(config.keptKeys, true);
      if (preserve) incomplete = true;
      else removeRollbackJournal(journal.u.record.id);
    } catch (e) {
      return { success: false, uacCancelled: elev.uacCancelled || undefined, logs: done.map((item) => `已撤销: ${item.title}`), error: `系统恢复已记录，但偏好同步或日志清理未完成；请在更改记录中重试恢复：${e instanceof Error ? e.message : String(e)}` };
    }
  }
  if (incomplete) return { success: false, uacCancelled: elev.uacCancelled || undefined, logs: done.map((item) => `已撤销: ${item.title}`), error: '早期恢复日志仍待证据确认，已保留供下次重试。' };
  const some = done.length > 0 && done.length < targetItems.length;
  if (elev.uacCancelled) {
    return { success: false, uacCancelled: true, logs: done.map((t) => `已撤销: ${t.title}`), error: some ? '未获得管理员授权，需要管理员权限的项目未撤销，其余已撤销。' : '未获得管理员授权，未撤销任何项目。' };
  }
  const failures = [...missingEvidence, ...unverifiableErrors, ...userErrors, ...adminErrors].map((l) => l.replace('>>> Error ', ''));
  return {
    success: done.length === targetItems.length && !elev.uacCancelled,
    logs: done.map((t) => `已撤销: ${t.title}`),
    error: done.length < targetItems.length ? (failures.length > 0 ? failures.join('；') : '部分更改未能撤销。') : undefined
  };
}

export async function rollbackSnapshot(snapshotId: string, actionIds?: string[], ctx?: ExecuteContext): Promise<ExecuteResult> {
  const one = await loadUndo(snapshotId, actionIds);
  if (typeof one === 'string') return { success: false, logs: [], error: one };
  return { ...(await undo([one], ctx)), snapshotId };
}

/** Several backups at once, for putting everything back before iSweep is removed. */
export async function rollbackMany(refs: { snapshotId: string; actionIds: string[] }[], ctx?: ExecuteContext): Promise<ExecuteResult> {
  if (!Array.isArray(refs)) return { success: false, logs: [], error: '无效的恢复请求' };
  const byId = new Map<string, string[]>();
  const errors: string[] = [];
  for (const r of refs) {
    if (!r || typeof r.snapshotId !== 'string' || !Array.isArray(r.actionIds) || r.actionIds.some((id) => typeof id !== 'string' || !id)) {
      errors.push('无效的恢复请求');
      continue;
    }
    byId.set(r.snapshotId, [...(byId.get(r.snapshotId) ?? []), ...r.actionIds]);
  }
  const undos: Undo[] = [];
  for (const [id, ids] of byId) {
    const one = await loadUndo(id, ids);
    if (typeof one === 'string') errors.push(one);
    else undos.push(one);
  }
  if (undos.length === 0) return { success: false, logs: [], error: errors.join('；') || '没有可恢复的项目' };
  const result = await undo(undos, ctx);
  if (errors.length > 0) return { ...result, success: false, error: [result.error, ...errors].filter(Boolean).join('；') };
  return result;
}
