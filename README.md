# iGuard

On-demand Windows 11 performance auditor, guarded temp/cache cleaner, desktop stability tuner, and snapshot rollback utility built with **Electron + React + TypeScript + Tailwind CSS**.

## Core Principles

- **Nothing in the background unless asked**: by default, closing the window exits every process. The optional guard keeps a tray icon (with the window destroyed), checks every five minutes and can start at sign-in; weekly cleaning is opt-in too.
- **Everything reversible is reversible**: startup entries use the same switch as Task Manager, services are set to Manual rather than disabled, and blocked programs are never uninstalled.
- **Stability-First Guardrails**:
  - Preserves Windows **Balanced** power plan on dual-CCD AMD X3D CPUs (so `amd3dvcacheSvc` core parking stays healthy).
  - Automatically detects active virtual audio endpoints (e.g. NVIDIA Broadcast) and protects fan control (`AsusFanControlService`), remote access, and peripheral drivers.
  - Strictly separates **Safe Temp Cleanup** (`%TEMP%`, `CrashDumps`, `WER`) from **Protected Functional Caches** (Playwright, NuGet, `uv`, `pip`, NVIDIA `DXCache`, browser cache).
- **Pre-Flight Snapshots & Single-UAC Execution**:
  - Displays a full pre-execution Diff confirmation modal before making any system change.
  - Automatically writes a JSON backup snapshot and standalone `rollback.ps1` script to `%APPDATA%\iGuard\snapshots\` before execution.
  - Batches privileged operations into a single Windows UAC prompt and supports whole-snapshot or per-module independent rollback.
- **Fluent Mica Zen UI**:
  - Windows 11 frosted graphite UI with a live dynamic SVG health ring, native-style toggle switches, scaled frameless window controls (`Ctrl + = / - / 0`), and a global **`Ctrl + K`** command palette.

## Features

- What is using the computer, by memory and CPU
- Startup apps, services and scheduled tasks, with undo
- Third-party programs that restart themselves, discovered on each machine, with one-step blocking
- Focus mode that freezes chosen programs and thaws them afterwards
- Guarded temp/cache cleaning and a read-only look at what fills drive C
- Before/after comparison, low-space and disk health warnings
- Remembers what you chose to keep, and lists everything it switched off so one program can be turned back on
- Updates itself from GitHub releases (installed copies only; can be turned off)

## Development & Packaging

```bash
npm install
npm run build
npm run dist            # installer, latest.yml and blockmap in release/
npm run pack:portable
```

The standalone portable build outputs to `release/win-unpacked/iGuard.exe` (zero temp extraction, zero registry installation).
