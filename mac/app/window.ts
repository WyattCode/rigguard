import { BrowserWindow, type BrowserWindowConstructorOptions, nativeTheme } from 'electron'
import { join } from 'node:path'

export function createWindow(extra: BrowserWindowConstructorOptions = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 1100,
    minHeight: 720,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 24, y: 30 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#161618' : '#ffffff',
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
  void win.loadFile(join(__dirname, 'ui/index.html'))
  return win
}
