import path from 'path';
import { OPTIONAL_PROPERTY_PROBE, psq, runPsReadOnly } from './powershell';
import { aboutProgram, productName } from './about';
import { isProtectedProgram, type StartupRef } from './config';
import type { BackgroundApp, DiskInfo, ProcessMetric, StartupItem, StartupSource } from './types';

/** Read-only sweep of everything that can start on its own, plus physical disk health. */

interface RawRun { src: StartupSource; name: string; command: string; approved: string }
interface RawTask { path: string; name: string; disabled: boolean; command: string; author: string }
interface RawService { name: string; display: string; mode: string; state: string; command: string; company: string; pid: number }
interface RawStore { family: string; task: string; state: number; label: string; folder: string; exe: string }
interface RawDisk { name: string; media: string; health: string; size: number; system: boolean }
interface RawInventory {
  runs: RawRun[];
  tasks: RawTask[];
  services: RawService[];
  store: RawStore[];
  publishers: Record<string, string>;
  tray: string[];
  disks: RawDisk[];
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown, nonEmpty = false): value is string =>
  typeof value === 'string' && (!nonEmpty || value.length > 0);
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const nonNegativeInt = (value: unknown): value is number =>
  typeof value === 'number' && Number.isInteger(value) && value >= 0;
const RUN_SOURCES: Record<string, true> = {
  run_user: true,
  run_machine: true,
  run_machine32: true,
  folder_user: true,
  folder_common: true
};

function isRawInventory(value: unknown): value is RawInventory {
  if (!isObject(value)) return false;
  const { runs, tasks, services, store, publishers, tray, disks } = value;
  if (
    !Array.isArray(runs) ||
    !Array.isArray(tasks) ||
    !Array.isArray(services) ||
    !Array.isArray(store) ||
    !Array.isArray(tray) ||
    !Array.isArray(disks) ||
    !isObject(publishers)
  ) {
    return false;
  }
  return (
    runs.every(
      (r) =>
        isObject(r) &&
        typeof r.src === 'string' &&
        RUN_SOURCES[r.src] === true &&
        text(r.name, true) &&
        text(r.command) &&
        text(r.approved) &&
        (r.approved === '' || /^(?:[0-9a-fA-F]{2})+$/.test(r.approved))
    ) &&
    tasks.every(
      (t) =>
        isObject(t) &&
        text(t.path, true) &&
        t.path.startsWith('\\') &&
        text(t.name, true) &&
        typeof t.disabled === 'boolean' &&
        text(t.command) &&
        text(t.author)
    ) &&
    services.every(
      (s) =>
        isObject(s) &&
        text(s.name, true) &&
        text(s.display) &&
        text(s.mode, true) &&
        text(s.state, true) &&
        text(s.command) &&
        text(s.company) &&
        nonNegativeInt(s.pid)
    ) &&
    store.every(
      (s) =>
        isObject(s) &&
        text(s.family, true) &&
        text(s.task, true) &&
        nonNegativeInt(s.state) &&
        text(s.label) &&
        text(s.folder, true) &&
        text(s.exe)
    ) &&
    Object.values(publishers).every((publisher) => typeof publisher === 'string') &&
    tray.every((entry) => text(entry, true)) &&
    disks.every(
      (d) =>
        isObject(d) &&
        text(d.name) &&
        text(d.media) &&
        text(d.health) &&
        finite(d.size) &&
        d.size >= 0 &&
        typeof d.system === 'boolean'
    )
  );
}

export interface Inventory {
  /** False when the sweep failed, so "nothing found" is not mistaken for "nothing there". */
  ok: boolean;
  startup: StartupItem[];
  disks: DiskInfo[];
  /** Process id of each running third-party service, keyed by the startup item id. */
  servicePids: Map<string, number>;
  /** Executables that have shown a tray icon. */
  trayPaths: string[];
}

/** Where Windows keeps the on/off state of Store app startup tasks. */
export const STORE_ROOT = 'HKCU:\\Software\\Classes\\Local Settings\\Software\\Microsoft\\Windows\\CurrentVersion\\AppModel\\SystemAppData';

const APPROVED_ROOT = 'Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\StartupApproved';

export function startupRef(item: { source: StartupSource; name: string }): StartupRef | null {
  switch (item.source) {
    case 'run_user': return { hive: 'HKCU', sub: 'Run', name: item.name };
    case 'run_machine': return { hive: 'HKLM', sub: 'Run', name: item.name };
    case 'run_machine32': return { hive: 'HKLM', sub: 'Run32', name: item.name };
    case 'folder_user': return { hive: 'HKCU', sub: 'StartupFolder', name: item.name };
    case 'folder_common': return { hive: 'HKLM', sub: 'StartupFolder', name: item.name };
    default: return null;
  }
}

export const approvedKey = (ref: StartupRef) => `${ref.hive}:\\${APPROVED_ROOT}\\${ref.sub}`;

/** The folder (or, for a loose exe, the exe itself) that stands for the program behind a command line. */
export function programKeyOf(command: string): string {
  const exe = exeFromCommand(command);
  // Hosts such as rundll32 or cmd run many unrelated things; their memory belongs to none of them.
  if (!/^[a-z]:\\/i.test(exe) || /^[a-z]:\\windows\\/i.test(exe)) return '';
  return (installFolder(exe) ?? exe).toLowerCase();
}

/** "so.stencil.tern.remote" is a name for machines; the folder the program is installed in is one for people. */
export function readable(label: string, command: string): string {
  if (!/^(com|org|net|io|so|cn|app|dev|ai|co)(\.[\w-]+){2,}$/i.test(label)) return label;
  // Electron apps installed by Squirrel say their own name; the exe on the start entry is its updater.
  const squirrel = label.match(/^com\.squirrel\.([\w-]+)/i)?.[1];
  if (squirrel) return squirrel[0].toUpperCase() + squirrel.slice(1);
  const exe = exeFromCommand(command);
  // A host such as cmd or node runs whatever it is given, so where it sits says nothing about the program.
  if (!programKeyOf(command) || /\\(node|pythonw?|javaw?|pwsh)\.exe$|\\windowsapps\\/i.test(exe)) return label;
  const name = (installFolder(exe) ?? exe).split('\\').pop()!.replace(/\.exe$/i, '');
  return name && !/^(update|updater|launcher|setup)$/i.test(name) ? name[0].toUpperCase() + name.slice(1) : label;
}

/** Some services end the name they show with their own service name, version number and all. */
export const serviceLabel = (name: string, display: string) => (display.endsWith(` (${name})`) ? display.slice(0, -name.length - 3).trim() : display) || name;

/** The exe whose icon stands for a command line, if it names one outright. */
export function iconOf(command: string): string | undefined {
  const exe = exeFromCommand(command);
  return /^[a-z]:\\.+\.exe$/i.test(exe) && !/^[a-z]:\\windows\\/i.test(exe) ? exe : undefined;
}

/** Pulls the program path out of a command line such as "C:\a b\x.exe" --flag */
export function exeFromCommand(command: string): string {
  // "conhost --headless x.exe" only hides x's console window; x is the program.
  const hidden = command.match(/^\s*(?:"[^"]*\\conhost(?:\.exe)?"|[^"]*?\\conhost(?:\.exe)?|conhost(?:\.exe)?)\s+--headless\s+(.+)$/i);
  if (hidden) return exeFromCommand(hidden[1]);
  const found = firstPath(command);
  // ".." left in the path would file the program under the folder it only passes through.
  return /\\\.{1,2}\\/.test(found) ? path.win32.normalize(found) : found;
}

function firstPath(command: string): string {
  const expanded = command.replace(/%([^%]+)%/g, (all, name) => process.env[name] ?? all).trim();
  const quoted = expanded.match(/^"([^"]+)"/);
  if (quoted) return quoted[1];
  const exe = expanded.match(/^(.*?\.(?:exe|cmd|bat|com|vbs|ps1|lnk))(?:\s|$)/i);
  return exe ? exe[1] : expanded.split(' ')[0];
}

// Short names need word boundaries: "preset" is not ESET and "Technologies" is not Logitech.
const SECURITY_RE = /defender|securityhealth|antivirus|kaspersky|bitdefender|\beset\b|avast|\bavg\b|norton|mcafee|huorong|火绒|360safe|360tray|qqpcmgr|安全/i;
const HARDWARE_RE = /nvidia|advanced micro|\bamd|\bintel(?!lig)|realtek|razer|logitech|\blogi\b|synaptics|\belan\b|dolby|nahimic|asus.*fan|fancontrol|\bwaves|audio|bluetooth|wacom/i;
// Cooling, lighting, hotkeys, tablets and other peripherals: closing one can lose a fan curve or a key.
const CONTROL_RE =
  /nzxt|l-connect|signalrgb|openrgb|masterplus|cooler ?master|afterburner|\bicue|corsair|steelseries|ngenuity|hyperx|huion|xp-?pen|pentablet|stream ?deck|hp ?hotkey|lenovo ?(utility|hotkey|fn)|tphkload|asusoptimization|armoury ?crate|omen ?(command|gaming)|alienware ?command|\bawcc|predatorsense|nitrosense|legion ?(zone|space)|lzservice|imcontroller|gigabyte ?control|easytune|rgb ?fusion|aorus ?engine|msi ?center|dragon ?center|mystic[_ ]?light|ledkeeper|sonic ?studio|rstmwservice|iastor|\batie[cs][lr]xx|\bxtu|throttlestop/i;
const LOCKED_SERVICES = new Set(['amd3dvcachesvc', 'asusfancontrolservice']);

const INPUT_RE = /wetype|输入法|sogou.*(pinyin|input|ime|cloud)|sgtool|baidupinyin|iflyime|qqpinyin|qqwubi/i;

export const cautionFor = (text: string): string | undefined =>
  INPUT_RE.test(text) ? '输入法组件，关闭后可能无法输入中文' : HARDWARE_RE.test(text) || CONTROL_RE.test(text) ? '与硬件驱动相关，关闭后对应功能可能失效' : undefined;
export const isSecurity = (text: string) => SECURITY_RE.test(text);
/** A collector of usage data sits in a hardware maker's folder, but nothing on the computer needs it. */
const collects = (about: string | undefined) => Boolean(about?.includes('使用数据'));

// Browsers and a few others register under names nobody would recognise.
const KNOWN_NAMES: [RegExp, string][] = [
  [/^MicrosoftEdgeAutoLaunch/i, 'Microsoft Edge'],
  [/^GoogleChromeAutoLaunch/i, 'Google Chrome'],
  [/^Mozilla-Firefox-/i, 'Firefox']
];

export function friendly(name: string): string {
  const known = KNOWN_NAMES.find(([re]) => re.test(name));
  if (known) return known[1];
  // Some installers register themselves as "Name.Name".
  return name.replace(/^electron\.app\./i, '').replace(/\.lnk$/i, '').replace(/^(.+)\.\1$/i, '$1').replace(/_[0-9A-F]{8,}$/i, '').replace(/[-_]?\{[0-9A-F-]{30,}\}/i, '');
}

export async function runInventory(managedServices: string[], onLine?: (line: string) => void): Promise<Inventory> {
  const ps = `
$ErrorActionPreference = 'Stop'
${OPTIONAL_PROPERTY_PROBE}
$runs = New-Object System.Collections.ArrayList
function Get-Approved($key, $name) {
  $item = Get-IgOptionalProperty $key $name
  if ($null -eq $item) { return '' }
  $v = $item.PSObject.Properties[$name].Value
  if ($null -eq $v) { return '' }
  return (($v | ForEach-Object { $_.ToString('X2') }) -join '')
}
$root = 'Software\\Microsoft\\Windows\\CurrentVersion'
$sources = @(
  @{ src='run_user';      key="HKCU:\\$root\\Run";                               ok="HKCU:\\$root\\Explorer\\StartupApproved\\Run" },
  @{ src='run_machine';   key="HKLM:\\$root\\Run";                               ok="HKLM:\\$root\\Explorer\\StartupApproved\\Run" },
  @{ src='run_machine32'; key="HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run"; ok="HKLM:\\$root\\Explorer\\StartupApproved\\Run32" }
)
foreach ($s in $sources) {
  $k = Invoke-IgRead { Get-Item -LiteralPath $s.key } -AllowNotFound
  if ($k) {
    $names = Invoke-IgRead { $k.GetValueNames() }
    foreach ($n in $names) {
      if (-not $n) { continue }
      $command = Invoke-IgRead { $k.GetValue($n) }
      [void]$runs.Add(@{ src=$s.src; name=$n; command=[string]$command; approved=(Get-Approved $s.ok $n) })
    }
  }
}
$shell = New-Object -ComObject WScript.Shell
$folders = @(
  @{ src='folder_user';   dir=[Environment]::GetFolderPath('Startup');       ok="HKCU:\\$root\\Explorer\\StartupApproved\\StartupFolder" },
  @{ src='folder_common'; dir=[Environment]::GetFolderPath('CommonStartup'); ok="HKLM:\\$root\\Explorer\\StartupApproved\\StartupFolder" }
)
foreach ($f in $folders) {
  $files = Invoke-IgRead { Get-ChildItem -LiteralPath $f.dir -File } -AllowNotFound
  foreach ($file in $files) {
    if ($file.Name -eq 'desktop.ini') { continue }
    $target = $file.FullName
    if ($file.Extension -eq '.lnk') { $t = Invoke-IgRead { $shell.CreateShortcut($file.FullName).TargetPath }; if ($t) { $target = '"' + $t + '"' } }
    [void]$runs.Add(@{ src=$f.src; name=$file.Name; command=$target; approved=(Get-Approved $f.ok $file.Name) })
  }
}
$tasks = @(Get-ScheduledTask -ErrorAction Stop | Where-Object {
  $_.Triggers | Where-Object { $_.CimClass.CimClassName -match 'LogonTrigger|BootTrigger' }
} | ForEach-Object {
  $a = $_.Actions | Where-Object { $_.Execute } | Select-Object -First 1
  $run = [string]$a.Execute
  # conhost --headless only hides a console window; the program is in the arguments.
  if ($run -match 'conhost(\\.exe)?"?$') { $run = "$run $($a.Arguments)" }
  @{ path=$_.TaskPath; name=$_.TaskName; disabled=($_.State -eq 'Disabled'); command=$run; author=[string]$_.Author }
})
$managed = @(${managedServices.map(psq).join(', ')})
$services = @(Get-CimInstance Win32_Service -ErrorAction Stop | Where-Object {
  (@('Auto', 'Boot', 'System') -contains $_.StartMode -or $managed -contains $_.Name) -and $_.PathName -and $_.PathName -notmatch '(?i)^"?[a-z]:\\\\windows\\\\'
} | ForEach-Object {
  $exe = if ($_.PathName -match '^"([^"]+)"') { $matches[1] } elseif ($_.PathName -match '^(.*?\\.exe)') { $matches[1] } else { $_.PathName }
  $co = ''
  if (Invoke-IgRead { Test-Path -LiteralPath $exe }) { $co = [string](Invoke-IgRead { Get-Item -LiteralPath $exe }).VersionInfo.CompanyName }
  @{ name=$_.Name; display=$_.DisplayName; mode=$_.StartMode; state=$_.State; command=$_.PathName; company=$co; pid=[int]$_.ProcessId }
})

# Store apps keep their own switch, the same one Task Manager flips.
$store = New-Object System.Collections.ArrayList
$packages = Invoke-IgRead { Get-ChildItem -LiteralPath '${STORE_ROOT}' } -AllowNotFound
$states = @(foreach ($pkg in $packages) {
  $storeTasks = Invoke-IgRead { Get-ChildItem -LiteralPath $pkg.PSPath } -AllowNotFound
  foreach ($t in $storeTasks) {
    $stateItem = Get-IgOptionalProperty $t.PSPath 'State'
    $s = if ($null -ne $stateItem) { $stateItem.State } else { $null }
    if ($null -ne $s) { @{ family=$pkg.PSChildName; task=$t.PSChildName; state=[int]$s } }
  }
})
if ($states.Count -gt 0) {
  $pkgs = @{}
  $appxPackages = Invoke-IgRead { Get-AppxPackage }
  foreach ($p in $appxPackages) { $pkgs[$p.PackageFamilyName] = $p }
  $startApps = @(Invoke-IgRead { Get-StartApps })
  foreach ($st in $states) {
    $p = $pkgs[$st.family]
    if (-not $p -or -not $p.InstallLocation) { continue }
    $manifest = Invoke-IgRead { Get-Content -LiteralPath (Join-Path $p.InstallLocation 'AppxManifest.xml') -Encoding UTF8 }
    [xml]$m = ($manifest -join [Environment]::NewLine)
    $declared = @($m.Package.Applications.Application.Extensions.Extension | Where-Object { $_.Category -eq 'windows.startupTask' } | ForEach-Object { $_.StartupTask.TaskId })
    if ($declared -notcontains $st.task) { continue }
    $label = [string](@($startApps | Where-Object { $_.AppID -like "$($st.family)!*" })[0].Name)
    if (-not $label) { $label = [string]$m.Package.Properties.DisplayName }
    if (-not $label -or $label -like 'ms-resource:*') { $label = [string]$p.Name }
    $main = [string](@($m.Package.Applications.Application)[0].Executable)
    $exe = if ($main) { Join-Path $p.InstallLocation $main } else { '' }
    [void]$store.Add(@{ family=$st.family; task=$st.task; state=$st.state; label=$label; folder=[string]$p.InstallLocation; exe=$exe })
  }
}
$publishers = @{}
foreach ($r in $runs) {
  $c = [Environment]::ExpandEnvironmentVariables($r.command)
  $exe = if ($c -match '^"([^"]+)"') { $matches[1] } elseif ($c -match '^(.*?\\.exe)') { $matches[1] } else { $c }
  if (Invoke-IgRead { Test-Path -LiteralPath $exe -PathType Leaf }) { $publishers[$exe] = [string](Invoke-IgRead { Get-Item -LiteralPath $exe }).VersionInfo.CompanyName }
}
Write-Output '===PART startup==='
$systemDrive = [string]$env:SystemDrive
if ($systemDrive -notmatch '^[a-zA-Z]:') { $systemDrive = [string]$env:SystemRoot }
$driveLetter = if ($systemDrive -match '^[a-zA-Z]:') { $Matches[0] } else { '' }
if (-not $driveLetter) { throw 'System drive is missing from SystemDrive and SystemRoot' }
$sysDisk = [string](Invoke-IgRead { Get-Partition -DriveLetter $driveLetter.TrimEnd(':') }).DiskNumber
$disks = @(Invoke-IgRead { Get-PhysicalDisk | ForEach-Object { @{ name=[string]$_.FriendlyName; media=[string]$_.MediaType; health=[string]$_.HealthStatus; size=[math]::Round($_.Size / 1GB, 0); system=([string]$_.DeviceId -eq $sysDisk) } } })
# Programs that have shown an icon by the clock. Windows keeps the list for its own settings page.
$trayKeys = Invoke-IgRead { Get-ChildItem -LiteralPath 'HKCU:\\Control Panel\\NotifyIconSettings' } -AllowNotFound
$tray = @($trayKeys | Where-Object { $null -ne $_ } | ForEach-Object {
  $item = Get-IgOptionalProperty $_.PSPath 'ExecutablePath'
  if ($null -ne $item) { [string]$item.ExecutablePath }
} | Where-Object { $_ })
Write-Output '===PART disks==='
Write-Output '===INV_BEGIN==='
@{ runs=@($runs); tasks=$tasks; services=$services; publishers=$publishers; disks=$disks; store=@($store); tray=$tray } | ConvertTo-Json -Depth 4 -Compress
Write-Output '===INV_END==='
`;
  const res = await runPsReadOnly(ps, 40000, onLine);
  const failed: Inventory = { ok: false, startup: [], disks: [], servicePids: new Map(), trayPaths: [] };
  if (res.exitCode !== 0) return failed;
  const match = res.stdout.match(/===INV_BEGIN===\s*([\s\S]*?)\s*===INV_END===/);
  if (!match) return failed;
  let parsed: unknown;
  try {
    parsed = JSON.parse(match[1]);
  } catch {
    return failed;
  }
  if (!isRawInventory(parsed)) return failed;
  const raw = parsed;
  const publishers = new Map(Object.entries(raw.publishers).map(([k, v]) => [k.toLowerCase(), v]));
  const startup: StartupItem[] = [];
  const servicePids = new Map<string, number>();

  type Draft = Omit<StartupItem, 'id' | 'locked' | 'caution' | 'about' | 'memMb' | 'running' | 'hasWindow' | 'programKey'>;
  const push = (item: Draft & { key: string; lockedExtra?: boolean; programKey?: string }) => {
    const { key, lockedExtra, programKey, ...rest } = item;
    const text = `${rest.name} ${rest.label} ${rest.publisher} ${rest.command}`;
    const exe = exeFromCommand(rest.command).split('\\').pop();
    // Store apps live in a folder named after the package, which says more than the exe inside it.
    const pkg = rest.command.match(/\\WindowsApps\\([^_\\]+)_/i)?.[1];
    startup.push({
      ...rest,
      label: productName([rest.name, exe]) ?? readable(rest.label, rest.command),
      iconPath: rest.iconPath ?? iconOf(rest.command),
      id: `${rest.source}|${key}`,
      programKey: programKey ?? programKeyOf(rest.command),
      memMb: 0,
      running: false,
      hasWindow: false,
      locked:
        Boolean(lockedExtra) ||
        isSecurity(text) ||
        isProtectedProgram(rest.name) ||
        isProtectedProgram(exeFromCommand(rest.command).split('\\').pop()!.replace(/\.exe$/i, '')),
      caution: collects(aboutProgram([pkg, rest.name, rest.label, exe])) ? undefined : cautionFor(text),
      about: aboutProgram([pkg, rest.name, rest.label, exe], rest.publisher)
    });
  };

  for (const r of raw.runs) {
    if (/^(iguard|isweep)$|^electron\.app\.(iguard|isweep)$|^com\.wyatt\.rigguard$/i.test(r.name)) continue; // iSweep's own switch lives in 设置
    push({
      key: r.name,
      source: r.src,
      name: r.name,
      label: friendly(r.name),
      command: r.command,
      publisher: publishers.get(exeFromCommand(r.command).toLowerCase()) || '',
      // Task Manager stores an odd first byte for "disabled".
      enabled: !r.approved || (parseInt(r.approved.slice(0, 2), 16) & 1) === 0,
      // Keep an explicit empty string for "no StartupApproved value"; JSON must not omit it,
      // because a missing field is malformed and must not authorize removing an existing value.
      approvedHex: r.approved,
      requiresAdmin: r.src === 'run_machine' || r.src === 'run_machine32' || r.src === 'folder_common'
    });
  }
  for (const t of raw.tasks) {
    const full = `${t.path}${t.name}`;
    push({
      key: full,
      source: 'task',
      name: full,
      label: friendly(t.name),
      command: t.command,
      publisher: t.author && !t.author.includes('\\') ? t.author : '',
      enabled: !t.disabled,
      requiresAdmin: true,
      // A Microsoft task folder alone says nothing about ownership; lock actual Windows tasks instead.
      lockedExtra:
        /^\\Microsoft\\Windows\\/i.test(t.path) ||
        /^[a-z]:\\windows\\/i.test(exeFromCommand(t.command)) ||
        isProtectedProgram(t.name)
    });
  }
  for (const s of raw.services) {
    if (/microsoft/i.test(s.company)) continue;
    if (s.pid > 0) servicePids.set(`service|${s.name}`, s.pid);
    push({
      key: s.name,
      source: 'service',
      name: s.name,
      label: serviceLabel(s.name, s.display || ''),
      command: s.command,
      publisher: s.company,
      enabled: s.mode === 'Auto' || s.mode === 'Boot' || s.mode === 'System',
      serviceStartMode: s.mode,
      requiresAdmin: true,
      lockedExtra: LOCKED_SERVICES.has(s.name.toLowerCase())
    });
  }
  for (const s of raw.store) {
    push({
      key: `${s.family}\\${s.task}`,
      source: 'store',
      name: `${s.family}\\${s.task}`,
      label: s.label,
      command: s.folder,
      programKey: s.folder.toLowerCase(),
      iconPath: s.exe || undefined,
      publisher: '',
      // StartupTaskState: 0 disabled, 1 disabled by user, 2 enabled, 3 and 4 are set by policy.
      enabled: s.state === 2 || s.state === 4,
      storeState: s.state,
      requiresAdmin: false,
      lockedExtra: s.state >= 3
    });
  }
  startup.sort((a, b) => Number(b.enabled) - Number(a.enabled) || a.label.localeCompare(b.label, 'zh-CN'));

  return {
    ok: true,
    startup,
    disks: raw.disks.map((d) => ({ name: d.name, mediaType: d.media, health: d.health, sizeGb: d.size, system: d.system })),
    servicePids,
    trayPaths: raw.tray.map(expandKnownFolder)
  };
}

/** The tray list writes well-known folders as ids, e.g. {6D809377-...}\Vendor\app.exe */
function expandKnownFolder(path: string): string {
  const env = process.env;
  const windows = env.SystemRoot || 'C:\\Windows';
  const known: Record<string, string | undefined> = {
    '6D809377-6AF0-444B-8957-A3773F02200E': env.ProgramW6432 || env.ProgramFiles,
    '905E63B6-C1BF-494E-B29C-65B732D3D21A': env.ProgramFiles,
    '7C5A40EF-A0FB-4BFC-874A-C0F2E0B9FA8E': env['ProgramFiles(x86)'],
    'F38BF404-1D43-42F2-9305-67DE0B28FC23': windows,
    '1AC14E77-02E7-4E5D-B744-2EB1AE5198B7': `${windows}\\System32`,
    'F1B32785-6FBA-4FCF-9D55-7B8E7F157091': env.LOCALAPPDATA,
    '3EB685DB-65F9-4CF6-A03A-E3EF65729F3D': env.APPDATA
  };
  return path.replace(/^\{([0-9A-F-]+)\}/i, (all, id: string) => known[id.toUpperCase()] || all);
}

const lower = (s: string) => s.toLowerCase();

const GENERIC_DIR = /^(bin|cmd|app|application|apps|resources|lib|libexec|usr|mingw32|mingw64|win32|win64|x86|x64|current|service|services|server|tools|v?\d+(\.\d+)*)$/i;

// Folders shared by unrelated programs. Blocking one of these would stop everything inside it.
const SHARED_DIR = /^(users|public|downloads|desktop|documents|videos|pictures|music|onedrive.*|appdata|local|roaming|locallow|temp|tmp|programs|packages|microsoft|common files)$/i;

/** The folder that stands for "one program", e.g. C:\Program Files\Vendor or ...\AppData\Local\App */
export function installFolder(exe: string): string | null {
  const parts = exe.split('\\');
  if (parts.length < 3 || !/^[a-z]:$/i.test(parts[0])) return null;
  const low = parts.map(lower);
  if (low[1] === 'windows') return null;
  const userAppData = low[1] === 'users' && low[3] === 'appdata';
  const perUserVendor = userAppData && (low[4] === 'local' || low[4] === 'roaming');
  let depth: number;
  if (low[1] === 'program files' || low[1] === 'program files (x86)' || low[1] === 'programdata') depth = 3;
  else if (userAppData) depth = low[5] === 'programs' ? 7 : 6;
  else depth = parts.length - 1;
  if (parts.length <= depth) return null; // a loose exe directly in a shared folder
  // Vendor folders often hold several unrelated products (Vendor\Product), so go one level deeper.
  if ((perUserVendor || (depth === 3 && low[1] !== 'programdata')) && parts.length > depth + 1 && !GENERIC_DIR.test(parts[depth])) depth++;
  const own = parts.slice(0, depth);
  // A folder right under a drive, a user profile, or any shared folder is not "one program".
  if (own.length < 3 || SHARED_DIR.test(own[own.length - 1]) || (low[1] === 'users' && own.length <= 3)) return null;
  return own.join('\\');
}

function hash(s: string): string {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) >>> 0;
  return h.toString(36);
}

/**
 * Whether a program has a tray icon, matched by folder or else by process name. Undefined when the
 * list could not be read; the home page then leaves the program unticked, as we cannot tell.
 */
export function hasTrayIcon(trayPaths: string[], folder: string | undefined, processNames: string[]): boolean | undefined {
  if (trayPaths.length === 0) return undefined;
  const paths = trayPaths.map(lower);
  if (folder) return paths.some((p) => p.startsWith(`${lower(folder)}\\`));
  const names = new Set(processNames.map((n) => `${lower(n)}.exe`));
  return paths.some((p) => names.has(p.split('\\').pop()!));
}

/** Groups processes, services, tasks and startup entries into third-party programs. */
export function discoverApps(
  procs: ProcessMetric[],
  startup: StartupItem[],
  cores: number,
  whitelist: Set<string>,
  trayPaths: string[],
  includeDisabled = false
): BackgroundApp[] {
  const apps = new Map<string, BackgroundApp>();
  const get = (folder: string): BackgroundApp => {
    const id = lower(folder);
    let app = apps.get(id);
    if (!app) {
      app = {
        key: `app_${hash(id)}`,
        label: folder.split('\\').pop() || folder,
        publisher: '',
        folder,
        processNames: [], serviceNames: [], taskNames: [], startupIds: [],
        runningCount: 0, memMb: 0, cpuPct: 0, hasWindow: false
      };
      apps.set(id, app);
    }
    return app;
  };

  // Folders holding anything locked or protected are never offered: blocking acts on the whole folder.
  const offLimits = new Set<string>();
  for (const item of startup) {
    const folder = installFolder(exeFromCommand(item.command));
    if (folder && (item.locked || isProtectedProgram(item.name))) offLimits.add(lower(folder));
  }
  for (const p of procs) {
    const folder = p.path ? installFolder(p.path) : null;
    if (folder && isProtectedProgram(p.name)) offLimits.add(lower(folder));
  }

  for (const item of startup) {
    const folder = installFolder(exeFromCommand(item.command));
    // Execution evidence also includes disabled entries, so an already blocked app can be rebuilt
    // from this scan instead of trusting its editable targets.json definition.
    if (!folder || (!item.enabled && !includeDisabled)) continue;
    const app = get(folder);
    if (item.source === 'service') app.serviceNames.push(item.name);
    else if (item.source === 'task') app.taskNames.push(item.name);
    else app.startupIds.push(item.id);
    // The program that starts at sign-in carries its real icon; a helper process often has none.
    if (item.source !== 'service' && item.source !== 'task') app.iconPath ||= item.iconPath;
    app.publisher ||= item.publisher;
  }
  for (const p of procs) {
    const folder = p.path ? installFolder(p.path) : null;
    if (!folder) continue;
    const app = get(folder);
    app.processNames.push(p.name);
    app.runningCount += p.count;
    app.memMb += p.wsMb;
    app.cpuPct += p.cpuDeltaPct / Math.max(1, cores);
    app.hasWindow ||= Boolean(p.hasWindow);
    app.publisher ||= p.company || '';
    app.iconPath ||= p.path;
  }
  for (const item of startup) {
    const folder = installFolder(exeFromCommand(item.command));
    const app = folder ? apps.get(lower(folder)) : undefined;
    if (app) app.iconPath ||= item.iconPath;
  }

  const out: BackgroundApp[] = [];
  for (const app of apps.values()) {
    // A protected item may sit deeper or higher than this folder, so compare in both directions.
    const own = lower(app.folder) + '\\';
    if ([...offLimits].some((dir) => own.startsWith(dir + '\\') || (dir + '\\').startsWith(own))) continue;
    const text = `${app.folder} ${app.label} ${app.publisher} ${app.serviceNames.join(' ')}`;
    const wakesItself = app.serviceNames.length + app.taskNames.length + app.startupIds.length > 0;
    // Leave out Windows itself, security software, ourselves, and anything the user is simply using.
    if (/microsoft|windowsapps|\\windows /i.test(text) || isSecurity(text) || /isweep|iguard|rigguard/i.test(text)) continue;
    // Only programs that bring themselves back can meaningfully be "blocked"; the rest show in the ranking.
    if (!wakesItself || [app.label, ...app.processNames].some((n) => whitelist.has(lower(n)))) continue;
    app.memMb = Math.round(app.memMb);
    app.cpuPct = Math.round(app.cpuPct * 10) / 10;
    // Only when everything in the folder is such a collector: a graphics app that ships one stays as it is.
    const parts = [...app.processNames, ...app.serviceNames];
    app.caution = parts.length > 0 && parts.every((n) => collects(aboutProgram([n]))) ? undefined : cautionFor(text);
    app.about = aboutProgram([app.label, ...app.processNames, ...app.serviceNames], app.publisher);
    app.tray = hasTrayIcon(trayPaths, app.folder, []);
    // Last, because everything above goes by the folder's own name.
    app.label = productName([app.label, ...app.processNames]) ?? app.label;
    out.push(app);
  }
  return out.sort((a, b) => b.memMb - a.memMb);
}
