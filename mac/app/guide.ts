// A small window that stays above System Settings and walks the user through granting Full Disk Access.
import { app, BrowserWindow, ipcMain, nativeImage, nativeTheme, screen, shell } from 'electron'
import { join, resolve } from 'node:path'
import type { GuideInfo } from '../shared/types.ts'
import { addsWithPlus } from '../shared/version.ts'

const ALL_FILES = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'

/** `busy` says whether iSweep is in the middle of a change, when it must not be restarted. */
export function registerGuide(main: () => BrowserWindow | undefined, busy: () => boolean): { close: () => void } {
  // iSweep.app, or Electron.app when run from source.
  const bundle = resolve(process.execPath, '../../..')
  const icon = nativeImage.createFromPath(join(__dirname, 'icon.png'))
  let guide: BrowserWindow | undefined

  const open = () => {
    if (guide && !guide.isDestroyed()) return guide.show()
    const area = screen.getDisplayMatching(main()?.getBounds() ?? screen.getPrimaryDisplay().bounds).workArea
    const width = 380
    const height = Math.min(790, area.height - 48)
    guide = new BrowserWindow({
      width,
      height,
      // The right edge: System Settings opens towards the middle of the screen.
      x: area.x + area.width - width - 24,
      y: area.y + 24,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      title: 'iSweep 授权引导',
      titleBarStyle: 'hiddenInset',
      backgroundColor: nativeTheme.shouldUseDarkColors ? '#1f1f23' : '#ffffff',
      webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    })
    // Above System Settings even while that is the active app.
    guide.setAlwaysOnTop(true, 'floating')
    guide.webContents.on('will-navigate', (e) => e.preventDefault())
    guide.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    void guide.loadFile(join(__dirname, 'ui/index.html'), { hash: 'guide' })
    guide.on('closed', () => {
      guide = undefined
      // Whatever happened in System Settings, the main window looks again.
      const win = main()
      if (win && !win.isDestroyed()) win.webContents.send('access:changed')
    })
  }

  ipcMain.handle('guide:open', open)
  ipcMain.handle('guide:close', () => guide?.close())
  ipcMain.handle(
    'guide:info',
    (): GuideInfo => ({ plus: addsWithPlus(process.getSystemVersion()), icon: icon.isEmpty() ? '' : icon.resize({ width: 160 }).toDataURL(), name: app.getName() }),
  )
  ipcMain.handle('guide:settings', () => shell.openExternal(ALL_FILES))
  ipcMain.handle('guide:reveal', () => shell.showItemInFolder(bundle))
  // Dragging the tile drags the app itself, so it can be dropped where System Settings asks for it.
  ipcMain.on('guide:drag', (event) => {
    if (!icon.isEmpty()) event.sender.startDrag({ file: bundle, icon: icon.resize({ width: 64 }) })
  })
  ipcMain.handle('guide:granted', () => {
    const win = main()
    if (win && !win.isDestroyed()) win.webContents.send('access:changed')
  })
  // A running app may not see new access until it starts again. Never in the middle of a clean: that would cut it short.
  ipcMain.handle('guide:relaunch', () => {
    if (busy()) return false
    app.relaunch()
    app.exit(0)
    return true
  })

  return { close: () => guide?.close() }
}
