# RigGuard

On-demand Windows 11 performance auditor, guarded temp/cache cleaner, desktop stability tuner, and snapshot rollback utility built with **Electron + React + TypeScript + Tailwind CSS**.

## Core Principles

- **Zero Background Residency**: No startup entries, no background Windows services, no system tray residency. Closing the window immediately exits 100% of processes (`0 MB` RAM / `0%` CPU).
- **Stability-First Guardrails**:
  - Preserves Windows **Balanced** power plan on dual-CCD AMD X3D CPUs (so `amd3dvcacheSvc` core parking stays healthy).
  - Automatically detects active virtual audio endpoints (e.g. NVIDIA Broadcast) and protects fan control (`AsusFanControlService`), remote access, and peripheral drivers.
  - Strictly separates **Safe Temp Cleanup** (`%TEMP%`, `CrashDumps`, `WER`) from **Protected Functional Caches** (Playwright, NuGet, `uv`, `pip`, NVIDIA `DXCache`, browser cache).
- **Pre-Flight Snapshots & Single-UAC Execution**:
  - Displays a full pre-execution Diff confirmation modal before making any system change.
  - Automatically writes a JSON backup snapshot and standalone `rollback.ps1` script to `%APPDATA%\RigGuard\snapshots\` before execution.
  - Batches privileged operations into a single Windows UAC prompt and supports whole-snapshot or per-module independent rollback.
- **Fluent Mica Zen UI**:
  - Windows 11 frosted graphite UI with a live dynamic SVG health ring, native-style toggle switches, scaled frameless window controls (`Ctrl + = / - / 0`), and a global **`Ctrl + K`** command palette.

## Development & Packaging

```bash
npm install
npm run build
npm run pack:portable
```

The standalone portable build outputs to `release/win-unpacked/RigGuard.exe` (zero temp extraction, zero registry installation).
