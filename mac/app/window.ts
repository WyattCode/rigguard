import { BrowserWindow, type BrowserWindowConstructorOptions, nativeTheme } from 'electron'
import { join } from 'node:path'

export function createWindow(extra: BrowserWindowConstructorOptions = {}, hash?: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1160,
    height: 720,
    minWidth: 940,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 22, y: 25 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#1e2121' : '#edf0ef',
    ...extra,
    webPreferences: {
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  void win.loadFile(join(__dirname, 'ui/index.html'), hash ? { hash } : undefined)
  return win
}
