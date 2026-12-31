// A small card that sits beside System Settings while the user grants Full Disk Access. The main window
// steps aside meanwhile, so there is one thing to look at.
import { app, BrowserWindow, ipcMain, nativeImage, screen, shell } from 'electron'
import { execFile } from 'node:child_process'
import { join, resolve } from 'node:path'
import { around, placeCard, stepFrom, type Rect } from '../shared/place.ts'
import type { GuideInfo, GuidePlace } from '../shared/types.ts'
import { addsWithPlus } from '../shared/version.ts'

const ALL_FILES = 'x-apple.systempreferences:com.apple.preference.security?Privacy_AllFiles'
/** Older macOS opens straight on the list, so there is one step less to show. */
const CARD = { width: 360, height: 460 }

// Where System Settings' windows are: the main one, and any dialog or file picker over it, which are
// windows of their own, the file picker on the modal layer. Owner, layer and bounds need no permission.
const FIND_SETTINGS = `
ObjC.import('CoreGraphics'); ObjC.import('AppKit')
const apps = $.NSRunningApplication.runningApplicationsWithBundleIdentifier('com.apple.systempreferences')
let out = ''
if (Number(apps.count) > 0) {
  const pid = apps.objectAtIndex(0).processIdentifier
  const list = ObjC.deepUnwrap(ObjC.castRefToObject($.CGWindowListCopyWindowInfo(1, 0))) || []
  const mine = list.filter((w) => w.kCGWindowOwnerPID === pid && (w.kCGWindowLayer === 0 || w.kCGWindowLayer === 8) && w.kCGWindowBounds.Height > 100 && w.kCGWindowBounds.Width > 200)
  if (mine.length) out = JSON.stringify(mine.map((w) => Object.assign({ Layer: w.kCGWindowLayer }, w.kCGWindowBounds)))
}
out`

function findSettings(found: (windows: (Rect & { layer: number })[]) => void) {
  execFile('/usr/bin/osascript', ['-l', 'JavaScript', '-e', FIND_SETTINGS], { timeout: 3000 }, (error, stdout) => {
    if (error) return
    const list = JSON.parse(stdout.trim() || '[]') as { X: number; Y: number; Width: number; Height: number; Layer: number }[]
    found(list.map((b) => ({ x: b.X, y: b.Y, width: b.Width, height: b.Height, layer: b.Layer })))
  })
}

/** `busy` says whether iSweep is in the middle of a change, when it must not be restarted;
 * `old` whether an entry from an earlier build may still be in the list. */
export function registerGuide(main: () => BrowserWindow | undefined, busy: () => boolean, old: () => boolean): { close: () => void } {
  // iSweep.app, or Electron.app when run from source.
  const bundle = resolve(process.execPath, '../../..')
  const icon = nativeImage.createFromPath(join(__dirname, 'icon.png'))
  let guide: BrowserWindow | undefined
  let place: GuidePlace = { side: 'right', step: 'list' }

  const openPage = () => void shell.openExternal(ALL_FILES)

  // When the "quit and reopen" alert was last on screen. macOS is meant to reopen the app after it and
  // once did not, so iSweep also asks to be reopened itself; a second copy gives way to the first.
  let askedToQuit = 0
  app.on('before-quit', () => {
    // During a clean the person is asked first, and iSweep may well stay.
    if (!busy() && Date.now() - askedToQuit < 3000) app.relaunch()
  })

  /** Keeps the card with the System Settings window, but leaves it alone where the user dragged it. */
  const follow = (card: BrowserWindow) => {
    let last = ''
    const look = () =>
      findSettings((windows) => {
        if (card.isDestroyed()) return
        place = { ...place, step: stepFrom(windows) }
        if (place.step === 'quit') askedToQuit = Date.now()
        // System Settings was closed: the card stays where it is.
        if (!windows.length) return
        const all = around(windows)
        const now = JSON.stringify(all)
        if (now === last) return
        last = now
        const at = placeCard(all, CARD, screen.getDisplayMatching(all).workArea)
        place = { ...place, side: at.side }
        card.setPosition(at.x, at.y)
      })
    const timer = setInterval(look, 400)
    card.once('closed', () => clearInterval(timer))
  }

  const open = () => {
    if (guide && !guide.isDestroyed()) return guide.showInactive()
    openPage()
    place = { side: 'right', step: 'list' }
    const area = screen.getDisplayMatching(main()?.getBounds() ?? screen.getPrimaryDisplay().bounds).workArea
    const card = (guide = new BrowserWindow({
      ...CARD,
      // Bottom right until System Settings is found.
      x: area.x + area.width - CARD.width - 12,
      y: area.y + area.height - CARD.height - 12,
      // A panel takes clicks and drags without pulling iSweep in front of System Settings.
      type: 'panel',
      // The user is in System Settings when they reach for the icon: that first press has to start the drag.
      acceptFirstMouse: true,
      frame: false,
      show: false,
      resizable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      alwaysOnTop: true,
      title: 'iSweep 授权引导',
      // The system's own see-through material. Always as if active: the card is used while System Settings is.
      vibrancy: 'popover',
      visualEffectState: 'active',
      backgroundColor: '#00000000',
      webPreferences: { preload: join(__dirname, 'preload.cjs'), contextIsolation: true, sandbox: true, nodeIntegration: false },
    }))
    // Above System Settings even while that is the active app.
    card.setAlwaysOnTop(true, 'floating')
    card.webContents.on('will-navigate', (e) => e.preventDefault())
    card.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
    void card.loadFile(join(__dirname, 'ui/index.html'), { hash: 'guide' })
    card.once('ready-to-show', () => {
      card.showInactive()
      main()?.hide()
      follow(card)
    })
    card.on('closed', () => {
      guide = undefined
      // Whatever happened in System Settings, the main window comes back and looks again.
      const win = main()
      if (!win || win.isDestroyed()) return
      win.show()
      win.webContents.send('access:changed')
    })
  }

  ipcMain.handle('guide:open', open)
  ipcMain.handle('guide:close', () => guide?.close())
  ipcMain.handle(
    'guide:info',
    (): GuideInfo => ({ plus: addsWithPlus(process.getSystemVersion()), icon: icon.isEmpty() ? '' : icon.resize({ width: 160 }).toDataURL(), name: app.getName(), old: old() }),
  )
  ipcMain.handle('guide:settings', openPage)
  ipcMain.handle('guide:place', () => place)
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
