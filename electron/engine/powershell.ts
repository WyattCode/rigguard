import { execFile } from 'child_process';
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { getRuntimeDir } from './config';

/**
 * PowerShell single-quoted literal. PowerShell also treats the typographic quotes
 * U+2018-U+201B as single quotes, so those have to be doubled too.
 */
export function psq(value: string): string {
  return `'${value.replace(/['\u2018\u2019\u201A\u201B]/g, '$&$&')}'`;
}

export interface PsRunResult {
  exitCode: number;
  stdout: string;
  stderr: string;
}

function writeTempPsScript(content: string, prefix: string): string {
  const id = crypto.randomBytes(4).toString('hex');
  const scriptPath = path.join(getRuntimeDir(), `${prefix}_${Date.now()}_${id}.ps1`);
  // UTF-8 with BOM so Windows PowerShell 5.1 always decodes Chinese text cleanly
  const withHeader = `\uFEFF[Console]::OutputEncoding = [System.Text.Encoding]::UTF8\n$OutputEncoding = [System.Text.Encoding]::UTF8\n${content}`;
  fs.writeFileSync(scriptPath, withHeader, 'utf8');
  return scriptPath;
}

/** @param onLine called with each line of output as the script writes it. */
export function runPsReadOnly(script: string, timeoutMs = 25000, onLine?: (line: string) => void): Promise<PsRunResult> {
  return new Promise((resolve) => {
    const scriptPath = writeTempPsScript(script, 'ro');
    const child = execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { timeout: timeoutMs, maxBuffer: 10 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        try {
          fs.unlinkSync(scriptPath);
        } catch {
          // ignore cleanup failure
        }
        const exitCode = err && typeof (err as NodeJS.ErrnoException).code === 'number'
          ? Number((err as NodeJS.ErrnoException).code)
          : err
            ? 1
            : 0;
        resolve({ exitCode, stdout: stdout || '', stderr: stderr || '' });
      }
    );
    if (onLine) {
      let rest = '';
      child.stdout?.on('data', (chunk) => {
        const lines = (rest + String(chunk)).split(/\r?\n/);
        rest = lines.pop() ?? '';
        lines.forEach(onLine);
      });
    }
  });
}

export interface ElevatedRunResult {
  success: boolean;
  uacCancelled: boolean;
  exitCode: number;
  logOutput: string;
}

/** @param onStarted called once Windows has let the script start, which is after the user said yes. */
export async function runPsElevated(script: string, prefix = 'admin', onStarted?: () => void): Promise<ElevatedRunResult> {
  const id = crypto.randomBytes(4).toString('hex');
  const logPath = path.join(getRuntimeDir(), `${prefix}_log_${Date.now()}_${id}.txt`);
  const startedPath = path.join(getRuntimeDir(), `${prefix}_started_${id}`);
  const wrapped = `
$ErrorActionPreference = 'Continue'
Set-Content -LiteralPath '${startedPath.replace(/'/g, "''")}' -Value 1
$__logFile = '${logPath.replace(/'/g, "''")}'
Start-Transcript -Path $__logFile -Force | Out-Null
try {
${script}
} finally {
  Stop-Transcript | Out-Null
}
`;
  const innerScript = writeTempPsScript(wrapped, `${prefix}_inner`);
  const launcher = `
$ErrorActionPreference = 'Stop'
try {
  $p = Start-Process -FilePath 'powershell.exe' -Verb RunAs -ArgumentList '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${innerScript}"' -Wait -PassThru
  Write-Output "ELEVATED_EXIT=$($p.ExitCode)"
} catch {
  Write-Output "UAC_CANCELLED=$($_.Exception.Message)"
  exit 1223
}
`;
  // Start-Process only returns when the script has finished, so watch for the script's own marker.
  const watch = onStarted
    ? setInterval(() => {
        if (!fs.existsSync(startedPath)) return;
        clearInterval(watch);
        onStarted();
      }, 250)
    : undefined;
  const res = await runPsReadOnly(launcher, 120000).finally(() => clearInterval(watch));
  try {
    fs.unlinkSync(startedPath);
  } catch {
    // never started, or already gone
  }
  let logOutput = '';
  try {
    if (fs.existsSync(logPath)) {
      logOutput = fs.readFileSync(logPath, 'utf8');
      fs.unlinkSync(logPath);
    }
  } catch {
    // ignore
  }
  try {
    fs.unlinkSync(innerScript);
  } catch {
    // ignore
  }

  const uacCancelled = res.exitCode === 1223 || res.stdout.includes('UAC_CANCELLED=');
  const match = res.stdout.match(/ELEVATED_EXIT=(\d+)/);
  const innerExit = match ? Number(match[1]) : res.exitCode;
  return {
    success: !uacCancelled && innerExit === 0,
    uacCancelled,
    exitCode: innerExit,
    logOutput: logOutput || res.stdout || res.stderr
  };
}
