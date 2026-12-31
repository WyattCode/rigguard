import { BrowserWindow, type BrowserWindowConstructorOptions, nativeTheme } from 'electron'
import { join } from 'node:path'

export function createWindow(extra: BrowserWindowConstructorOptions = {}, hash?: string): BrowserWindow {
  const win = new BrowserWindow({
    width: 1080,
    height: 740,
    minWidth: 940,
    minHeight: 600,
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 22, y: 25 },
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#0c2a33' : '#c6e9e9',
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
