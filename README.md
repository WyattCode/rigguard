# iSweep

A Windows 11 check-up, speed-up and cleanup tool. It shows what slows the computer down and what takes up space; what gets switched off or deleted is your decision. The interface is in Simplified Chinese.

Formerly iGuard. Built with Electron, React, TypeScript and Tailwind CSS.

## Download

Get the installer from the [latest release](https://github.com/WyattCode/rigguard/releases/latest). It is not code-signed, so Windows may warn: choose "More info", then "Run anyway".

## Features

- **Check-up**: what starts with Windows, what runs in the background, and what uses the memory and the processor. Tick what you want switched off; after a restart it shows whether that stayed off.
- **Startup and background**: startup apps, services and scheduled tasks, programs that restart themselves, and a focus mode that freezes chosen programs and thaws them afterwards.
- **Cleanup**: temporary files, crash dumps, browser, graphics and developer caches, and the Recycle Bin. Old installers in Downloads and the large files on drive C are listed, never deleted.
- **Performance**: a few power and sleep settings, each with what it costs, and the settings iSweep leaves alone and why.
- **History**: every setting change can be undone or restored, one program at a time.
- **Optional guard**: stays in the tray, checks every five minutes and sends a notification when something needs attention. Weekly cleanup of leftover files is also opt-in.
- **Updates**: installed copies update themselves from GitHub releases; this can be turned off.

## What it does not do

- It does not read, move, upload or clean chat history or personal files (WeChat, QQ, DingTalk, Feishu, documents, photos, downloads). Emptying the Recycle Bin removes whatever you had put there, and the confirmation says so.
- It does not clean the registry or offer a "free memory" button.
- It does not go online except to check for and download updates.
- It does not run in the background unless you turn that on: by default, closing the window ends every process.

## Safety

- A backup is written to `%APPDATA%\iSweep\snapshots\` before any setting is changed.
- Startup entries use the same switch as Task Manager, services are set to Manual rather than disabled, and nothing is uninstalled.
- Changes that need administrator rights are collected into one Windows prompt.
- Security software, remote access, fan control, audio and peripheral drivers that would lose a feature are protected or left unticked.
- Deleting files and ending programs cannot be undone, so both ask first.

## Development

```bash
npm install
npm run build
npm run dist            # installer, latest.yml and blockmap in release/
npm run pack:portable   # unpacked copy in release/win-unpacked/
```

The product definition is in [docs/产品定义.md](docs/产品定义.md), the cleanup rules in [docs/垃圾清理.md](docs/垃圾清理.md), and the release notes for maintainers in [HANDOFF.md](HANDOFF.md).
