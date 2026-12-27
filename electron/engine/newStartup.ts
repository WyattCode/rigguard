import fs from 'node:fs';
import path from 'node:path';
import { getRuntimeDir } from './config';
import { productName } from './about';
import { friendly } from './inventory';

/**
 * Programs that have put themselves into startup since the last look. Only the Run keys and the
 * Startup folders are read: they cost almost nothing on every pass, and they are where installers
 * put their entries. Services and scheduled tasks are left to the full check.
 */
export interface RunEntry {
  key: string;
  name: string;
  on: boolean;
}

/** Prints one line per entry: R, where it is, its "approved" bytes, its name; tabs in between. */
export const RUN_ENTRIES_PS = `
$cv = 'Software\\Microsoft\\Windows\\CurrentVersion'
function Say-Run($src, $ok, $name) {
  $v = (Get-ItemProperty -LiteralPath $ok -Name $name -ErrorAction SilentlyContinue).$name
  $hex = ''; if ($null -ne $v) { $hex = '{0:X2}' -f $v[0] }
  Write-Output ("R\`t{0}\`t{1}\`t{2}" -f $src, $hex, $name)
}
foreach ($s in @(
  @('run_user', "HKCU:\\$cv\\Run", "HKCU:\\$cv\\Explorer\\StartupApproved\\Run"),
  @('run_machine', "HKLM:\\$cv\\Run", "HKLM:\\$cv\\Explorer\\StartupApproved\\Run"),
  @('run_machine32', "HKLM:\\Software\\WOW6432Node\\Microsoft\\Windows\\CurrentVersion\\Run", "HKLM:\\$cv\\Explorer\\StartupApproved\\Run32")
)) {
  $k = Get-Item -LiteralPath $s[1]
  if ($k) { foreach ($n in $k.GetValueNames()) { if ($n) { Say-Run $s[0] $s[2] $n } } }
}
foreach ($f in @(
  @('folder_user', [Environment]::GetFolderPath('Startup'), "HKCU:\\$cv\\Explorer\\StartupApproved\\StartupFolder"),
  @('folder_common', [Environment]::GetFolderPath('CommonStartup'), "HKLM:\\$cv\\Explorer\\StartupApproved\\StartupFolder")
)) {
  foreach ($file in (Get-ChildItem -LiteralPath $f[1] -File)) { if ($file.Name -ne 'desktop.ini') { Say-Run $f[0] $f[2] $file.Name } }
}
Write-Output 'R-END'
`;

const OWN = /^(iguard|isweep)$|^electron\.app\.(iguard|isweep)$|^com\.wyatt\.rigguard$/i;

/** Null when the list did not arrive whole: an entry that is merely missing must not look new later. */
export function parseRunEntries(stdout: string): RunEntry[] | null {
  const lines = stdout.split(/\r?\n/);
  if (!lines.includes('R-END')) return null;
  return lines
    .filter((l) => l.startsWith('R\t'))
    .map((l) => {
      const [, src, hex, ...rest] = l.split('\t');
      const name = rest.join('\t');
      // Task Manager stores an odd first byte for "disabled".
      return { key: `${src}|${name.toLowerCase()}`, name, on: !hex || (parseInt(hex, 16) & 1) === 0 };
    })
    .filter((e) => e.name && !OWN.test(e.name));
}

/**
 * What is switched on now and was never seen before. The first look only takes stock. Everything
 * seen stays seen, so an entry that is switched off and on again is not reported here.
 */
export function findNew(seen: string[] | null, now: RunEntry[]): { fresh: RunEntry[]; seen: string[] } {
  const known = new Set(seen ?? []);
  const fresh = seen === null ? [] : now.filter((e) => e.on && !known.has(e.key));
  for (const e of now) known.add(e.key);
  return { fresh, seen: [...known] };
}

/** The name people know it by; otherwise its own, without the file ending. */
export const shownName = (name: string) => productName([name]) ?? friendly(name).replace(/\.(lnk|exe|url|bat|cmd)$/i, '');

export function newStartupText(fresh: RunEntry[]): { title: string; body: string } {
  const names = [...new Set(fresh.map((e) => shownName(e.name)))];
  return names.length === 1
    ? { title: `${names[0]} 已添加到开机启动`, body: '下次开机时将自动运行。点击查看或关闭。' }
    : { title: `${names.length} 个程序已添加到开机启动`, body: `${names.slice(0, 3).join('、')}${names.length > 3 ? ' 等' : ''}。点击查看或关闭。` };
}

const file = () => path.join(getRuntimeDir(), 'startup-seen.json');

export function readSeen(): string[] | null {
  try {
    const v = JSON.parse(fs.readFileSync(file(), 'utf8'));
    return Array.isArray(v) && v.every((x) => typeof x === 'string') ? v : null;
  } catch {
    return null;
  }
}

export function saveSeen(seen: string[]): void {
  try {
    fs.writeFileSync(file(), JSON.stringify(seen));
  } catch {
    /* the next look starts over by taking stock */
  }
}

/** With the guard off nothing is watched, so the next time it is switched on starts by taking stock. */
export function forgetSeen(): void {
  try {
    fs.rmSync(file(), { force: true });
  } catch {
    /* nothing to forget */
  }
}
