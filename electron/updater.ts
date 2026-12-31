import { app } from 'electron';
import fs from 'fs';
import path from 'path';
import { autoUpdater } from 'electron-updater';
import { loadUserConfig } from './engine/config';
import type { UpdateState } from './engine/types';

/**
 * New versions come from the project's GitHub releases. They download on their own and are installed
 * when iSweep quits, or straight away if the user asks. Only an installed copy can update itself.
 */
const FIRST_CHECK_MS = 8 * 1000;
// iSweep can sit in the tray for days, so a single check at start is not enough.
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

let state: UpdateState = { status: 'idle', current: app.getVersion() };
let publish: (next: UpdateState) => void = () => {};
let wasAuto = false;
let quitHandlerAdded = false;
let onSwitchedOn: () => void = () => {};

/** The installer leaves its uninstaller beside the exe; an unpacked copy has none. */
function installed(): boolean {
  if (!app.isPackaged) return false;
  try {
    return fs.readdirSync(path.dirname(process.execPath)).some((f) => /^Uninstall .+\.exe$/i.test(f));
  } catch {
    return false;
  }
}

function set(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch };
  publish(state);
}

export const updateState = () => state;

export function initUpdater(onChange: (next: UpdateState) => void): void {
  publish = onChange;
  if (!installed()) {
    set({ status: 'unsupported' });
    return;
  }
  // Installers downloaded while the app was called iGuard; nothing reads them any more.
  if (process.env.LOCALAPPDATA) fs.rm(path.join(process.env.LOCALAPPDATA, 'iguard-updater'), { recursive: true, force: true }, () => {});
  autoUpdater.autoDownload = true;
  autoUpdater.on('checking-for-update', () => set({ status: 'checking', message: undefined }));
  autoUpdater.on('update-not-available', () => set({ status: 'latest' }));
  autoUpdater.on('update-available', (info) => set({ status: 'downloading', version: info.version, percent: 0 }));
  autoUpdater.on('download-progress', (p) => set({ status: 'downloading', percent: Math.round(p.percent) }));
  autoUpdater.on('update-downloaded', (info) => set({ status: 'ready', version: info.version }));
  autoUpdater.on('error', (e) => {
    // A version already downloaded stays installable whatever happens to a later check.
    if (state.status !== 'ready') {
      const text = e instanceof Error ? e.message : String(e);
      set({ status: 'error', message: text.split('\n')[0].slice(0, 200) });
    }
  });
  applyUpdateSettings();
  const auto = () => {
    if (loadUserConfig().autoUpdate) checkForUpdate();
  };
  onSwitchedOn = auto;
  setTimeout(auto, FIRST_CHECK_MS);
  setInterval(auto, CHECK_EVERY_MS);
}

/** With the switch off nothing is installed behind the user's back, only on request. */
export function applyUpdateSettings(): void {
  const auto = loadUserConfig().autoUpdate;
  autoUpdater.autoInstallOnAppQuit = auto;
  const switchedOn = auto && !wasAuto;
  wasAuto = auto;
  if (!switchedOn) return;
  // The library hooks "install on quit" only when a download finishes with the switch on, so a
  // version fetched while it was off has to be hooked here.
  if (state.status === 'ready') {
    if (!quitHandlerAdded) {
      (autoUpdater as unknown as { addQuitHandler(): void }).addQuitHandler();
      quitHandlerAdded = true;
    }
  } else onSwitchedOn();
}

export function checkForUpdate(): void {
  if (state.status === 'unsupported' || state.status === 'checking' || state.status === 'downloading' || state.status === 'ready') return;
  // Failures arrive through the 'error' event.
  autoUpdater
    .checkForUpdates()
    .then((r) => r?.downloadPromise?.catch(() => {}))
    .catch(() => {});
}

/** Installs silently and starts the new version. */
export function installUpdate(): boolean {
  if (state.status !== 'ready') return false;
  autoUpdater.quitAndInstall(true, true);
  return true;
}
