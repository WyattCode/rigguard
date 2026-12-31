import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { gzipSync } from 'zlib';
import { StringDecoder } from 'string_decoder';
import { getRuntimeDir } from './config';

/**
 * PowerShell single-quoted literal. PowerShell also treats the typographic quotes
 * U+2018-U+201B as single quotes, so those have to be doubled too.
 */
export function psq(value: string): string {
  // Newlines must not survive into output markers: a damaged record could otherwise forge a line
  // that looks like a success marker. No literal in this app needs one.
  return `'${value.replace(/[\r\n]+/g, ' ').replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;
}

/** Read a property without hiding access errors as a missing value. */
export const OPTIONAL_PROPERTY_PROBE = String.raw`
function Get-IgIsNotFound($errorRecord) {
  $id = [string]$errorRecord.FullyQualifiedErrorId
  $reason = [string]$errorRecord.CategoryInfo.Reason
  return ($id -match 'NotFound|NoProcessFound') -or ($reason -match 'ObjectNotFound|ItemNotFound')
}
function Invoke-IgRead {
  param([scriptblock]$Scriptblock, [switch]$AllowNotFound)
  try {
    $ErrorActionPreference = 'Stop'
    $result = & $Scriptblock
    return $result
  } catch {
    if ($AllowNotFound -and (Get-IgIsNotFound $_)) { return $null }
    throw
  }
}
function Get-IgOptionalProperty($path, $name) {
  $ErrorActionPreference = 'Stop'
  try { $item = Get-ItemProperty -LiteralPath $path -ErrorAction Stop }
  catch {
    if ($_.CategoryInfo.Reason -match 'ObjectNotFound|ItemNotFound' -or $_.FullyQualifiedErrorId -match 'PathNotFound|ItemNotFound') { return $null }
    throw
  }
  if ($null -eq $item -or $null -eq $item.PSObject.Properties[$name]) { return $null }
  return $item
}
`;

export interface PsRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

export function powershellPath(): string {
  const root = process.env.SystemRoot || process.env.windir || 'C:\\Windows';
  return path.join(root, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
}

function withPsHeader(content: string): string {
  // UTF-8 with BOM so Windows PowerShell 5.1 always decodes Chinese text cleanly
  return `\uFEFF[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$OutputEncoding = [System.Text.Encoding]::UTF8\n${content}`;
}

function writeTempPsScript(content: string, prefix: string): { path: string; hash: string } {
  const id = crypto.randomBytes(4).toString('hex');
  const scriptPath = path.join(getRuntimeDir(), `${prefix}_${Date.now()}_${id}.ps1`);
  const bytes = Buffer.from(withPsHeader(content), 'utf8');
  // Trust only the bytes held in memory, never a read-back that a same-user process could replace.
  const hash = crypto.createHash('sha256').update(bytes).digest('hex');
  fs.writeFileSync(scriptPath, bytes);
  return { path: scriptPath, hash };
}

/** @param onLine called with each line of output as the script writes it. */
export function runPsReadOnly(script: string, timeoutMs = 25000, onLine?: (line: string) => void): Promise<PsRunResult> {
  return runPsEncoded(withPsHeader(script), timeoutMs, compressedPsEncoded, onLine);
}

export interface ElevatedRunResult {
  success: boolean;
  uacCancelled: boolean;
  exitCode: number;
  /** Zero-based admin step that failed; earlier steps completed. */
  failedActionIndex?: number;
  logOutput: string;
}

/** PowerShell -EncodedCommand expects base64 of the UTF-16LE bytes. */
const encodePs = (script: string) => Buffer.from(script, 'utf16le').toString('base64');

/** Keep large read-only scripts out of the command line and off disk. */
function compressedPsEncoded(script: string): string {
  return encodePs(compressedPsWrapper(script));
}

function compressedPsWrapper(script: string): string {
  const payload = gzipSync(Buffer.from(script, 'utf16le')).toString('base64');
  return `
$previousErrorActionPreference = $ErrorActionPreference
$previousProgressPreference = $ProgressPreference
try {
  $ProgressPreference = 'SilentlyContinue'
  $ErrorActionPreference = 'Stop'
  $bytes = [Convert]::FromBase64String('${payload}')
  $memory = [System.IO.MemoryStream]::new($bytes, $false)
  $gzip = [System.IO.Compression.GZipStream]::new($memory, [System.IO.Compression.CompressionMode]::Decompress)
  $reader = [System.IO.StreamReader]::new($gzip, [System.Text.Encoding]::Unicode)
  $content = $reader.ReadToEnd()
  $reader.Dispose()
  $gzip.Dispose()
  $memory.Dispose()
} catch {
  Write-Error $_
  exit 1
} finally {
  $ErrorActionPreference = $previousErrorActionPreference
  $ProgressPreference = $previousProgressPreference
}
& ([scriptblock]::Create($content))
`;
}

/** Exit-code base for an indexed admin step failure; leaves ordinary exit codes unambiguous. */
export const ADMIN_FAILURE_BASE = 100000;

function exitCodeOf(err: unknown): number {
  return err && typeof (err as NodeJS.ErrnoException).code === 'number'
    ? Number((err as NodeJS.ErrnoException).code)
    : err
      ? 1
      : 0;
}

/** Runs a script straight from the command line, so no script file exists to be replaced. */
function runPsEncoded(script: string, timeoutMs: number, encode: (value: string) => string = encodePs, onLine?: (line: string) => void): Promise<PsRunResult> {
  return new Promise((resolve) => {
    const child = execFile(
      powershellPath(),
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-EncodedCommand', encode(script)],
      { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        resolve({ exitCode: exitCodeOf(err), stdout: stdout || '', stderr: stderr || '' });
      }
    );
    if (onLine) {
      const decoder = new StringDecoder('utf8');
      let rest = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        const lines = (rest + decoder.write(chunk)).split(/\r?\n/);
        rest = lines.pop() ?? '';
        lines.forEach(onLine);
      });
      child.stdout?.on('end', () => {
        const tail = rest + decoder.end();
        if (tail) onLine(tail);
      });
    }
  });
}

/** @param onStarted called once Windows has let the script start, which is after the user said yes. */
export async function runPsElevated(script: string, prefix = 'admin', onStarted?: () => void): Promise<ElevatedRunResult> {
  const id = crypto.randomBytes(4).toString('hex');
  const logPath = path.join(getRuntimeDir(), `${prefix}_log_${Date.now()}_${id}.txt`);
  const startedPath = path.join(getRuntimeDir(), `${prefix}_started_${id}`);
  // Markers left by an interrupted run must not fire this run's watches or pollute its log.
  for (const stale of [startedPath, logPath]) {
    try {
      fs.rmSync(stale, { force: true });
    } catch {
      // ignore
    }
  }
  const wrapped = `
$ErrorActionPreference = 'Continue'
Set-Content -LiteralPath ${psq(startedPath)} -Value 1
${script}
`;
  // Hashing before the write closes the write/read-back race: replacement can fail verification, but
  // cannot replace the trusted baseline. The verifier still reads and executes one immutable byte array.
  const inner = writeTempPsScript(wrapped, `${prefix}_inner`);
  const innerScript = inner.path;
  const expectedHash = inner.hash;
  // The payload has to be on disk for size, but the elevated process must never execute a file another
  // process could have replaced while the user was deciding on the UAC prompt: it reads the bytes once,
  // checks their hash, and runs the content from memory. Both this verifier and the launcher itself are
  // delivered as encoded commands, so no executable script file exists outside the payload's hash check.
  const verifier = `
$ErrorActionPreference = 'Stop'
try {
  $bytes = [System.IO.File]::ReadAllBytes(${psq(innerScript)})
  $hash = ([System.BitConverter]::ToString([System.Security.Cryptography.SHA256]::Create().ComputeHash($bytes))).Replace('-', '').ToLowerInvariant()
  if ($hash -ne '${expectedHash}') {
    Add-Content -LiteralPath ${psq(logPath)} -Value 'ELEVATED_ERROR=payload integrity check failed' -Encoding UTF8
    exit 1
  }
  $content = [System.Text.Encoding]::UTF8.GetString($bytes).TrimStart([char]0xFEFF)
  $output = & ([scriptblock]::Create($content)) 2>&1
  if ($output) { $output | ForEach-Object { Add-Content -LiteralPath ${psq(logPath)} -Value ([string]$_) -Encoding UTF8 } }
  # The log is diagnostic, not an authority: any explicit action error makes the elevated run fail.
  $failedOutput = @($output | Where-Object { [string]$_ -match '^>>> Error' -or [string]$_ -match '^ELEVATED_ERROR=' })
  if ($failedOutput.Count -gt 0) { exit 1 }
} catch {
  Add-Content -LiteralPath ${psq(logPath)} -Value ("ELEVATED_ERROR=" + $_.Exception.Message) -Encoding UTF8
  exit 1
}
`;
  const innerArgs = `-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -EncodedCommand ${encodePs(verifier)}`;
  const launcher = `
$ErrorActionPreference = 'Stop'
try {
  $p = Start-Process -FilePath ${psq(powershellPath())} -Verb RunAs -ArgumentList ${psq(innerArgs)} -Wait -PassThru
  Write-Output "ELEVATED_EXIT=$($p.ExitCode)"
} catch {
  $native = $_.Exception.NativeErrorCode
  if ($null -eq $native -and $null -ne $_.Exception.InnerException) {
    $native = $_.Exception.InnerException.NativeErrorCode
  }
  Write-Output "ELEVATED_ERROR=$($_.Exception.Message) (NativeErrorCode=$native)"
  if ($native -eq 1223) {
    Write-Output 'UAC_CANCELLED='
    exit 1223
  }
  exit 1
}
`;
  // Start-Process only returns when the script has finished, so watch for the script's own marker.
  // The final check matters when a fast script finishes within one polling interval.
  let fired = false;
  const fire = () => {
    if (fired || !onStarted || !fs.existsSync(startedPath)) return;
    fired = true;
    onStarted();
  };
  const watch = onStarted ? setInterval(fire, 250) : undefined;
  let res: PsRunResult;
  try {
    // Start-Process -Wait returns only after the elevated child exits. Killing the launcher on a timer
    // could return and release the operation lock while that child is still changing the system.
    res = await runPsEncoded(launcher, 0);
  } finally {
    if (watch) clearInterval(watch);
    fire();
  }
  try {
    fs.unlinkSync(startedPath);
  } catch {
    // never started, or already gone
  }
  let logOutput = '';
  try {
    if (fs.existsSync(logPath)) logOutput = fs.readFileSync(logPath, 'utf8').replace(/^\uFEFF/, '');
  } catch {
    // ignore
  } finally {
    try {
      fs.unlinkSync(logPath);
    } catch {
      // ignore
    }
  }
  try {
    fs.unlinkSync(innerScript);
  } catch {
    // ignore
  }

  // Only the launcher's explicit native 1223 marker means that the user declined UAC.
  const uacCancelled = res.stdout.includes('UAC_CANCELLED=');
  const launchError = res.stdout.includes('ELEVATED_ERROR=');
  const exitLines = res.stdout.split(/\r?\n/).filter((line) => line.startsWith('ELEVATED_EXIT='));
  const match = exitLines.length === 1 ? /^ELEVATED_EXIT=(-?\d+)$/.exec(exitLines[0]) : null;
  const parsedExit = match ? Number(match[1]) : Number.NaN;
  const validInnerExit = match !== null && Number.isInteger(parsedExit) && parsedExit >= -2147483648 && parsedExit <= 2147483647;
  const innerExit = validInnerExit ? parsedExit : res.exitCode || 1;
  const outerFailed = res.exitCode !== 0;
  const success = validInnerExit && !uacCancelled && !launchError && !outerFailed && innerExit === 0;
  const failedActionIndex = validInnerExit && !uacCancelled && !launchError && !outerFailed && innerExit >= ADMIN_FAILURE_BASE && innerExit < ADMIN_FAILURE_BASE + 100000 ? innerExit - ADMIN_FAILURE_BASE : undefined;
  return {
    success,
    uacCancelled,
    exitCode: innerExit,
    failedActionIndex,
    logOutput: logOutput || res.stdout || res.stderr
  };
}
