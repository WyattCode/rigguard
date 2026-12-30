import { app, BrowserWindow, Menu, shell } from 'electron'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { readOnly, run } from '../engine/agents.ts'
import type { MenuCommand } from '../shared/types.ts'
import { registerAccess } from './access.ts'
import { registerGuide } from './guide.ts'
import { registerIpc } from './ipc.ts'
import { registerLook } from './look.ts'
import { isRefused } from './args.ts'
import { createWindow } from './window.ts'

app.setName('iSweep')

// A normal launch passes no options. Many Chromium options let another program drive iSweep or start
// programs in its name, so the packaged app refuses all of them except the ones macOS itself adds.
if (app.isPackaged && process.argv.slice(1).some(isRefused)) app.exit(1)

if (!app.requestSingleInstanceLock()) app.quit()
else {
  void app.whenReady().then(() => {
    // Development only: point the app at a made-up home folder.
    const fake = app.isPackaged ? undefined : process.env.ISWEEP_HOME
    const home = fake ?? homedir()
    const { busy } = registerIpc({
      home,
      library: fake ? join(fake, 'MachineLibrary') : '/Library',
      appDirs: [fake ? join(fake, 'MachineApplications') : '/Applications', join(home, 'Applications')],
      uid: userInfo().uid,
      records: fake ? join(fake, 'records.json') : join(app.getPath('userData'), 'records.json'),
      sandbox: !!fake,
      run: fake ? readOnly : run,
      trash: (path) => shell.trashItem(path),
    })

    // Before any window: a window takes its first colour from it.
    registerLook(join(fake ?? app.getPath('userData'), 'look.json'))

    // The guide is a second window, so "the window" has to be named.
    let mainWindow: BrowserWindow | undefined
    const open = () => {
      mainWindow = createWindow()
      mainWindow.on('closed', () => {
        mainWindow = undefined
        // The guide belongs to the main window: on its own it would have nothing to report to.
        guide.close()
      })
    }
    const access = registerAccess(home, join(fake ?? app.getPath('userData'), 'access.json'))
    const guide = registerGuide(() => mainWindow, busy, access.old)
    // Settings is a window of its own, as on any Mac: one of it, brought forward when asked for again.
    let settings: BrowserWindow | undefined
    const openSettings = () => {
      if (settings) return settings.focus()
      settings = createWindow({ width: 520, height: 440, minWidth: 520, minHeight: 440, resizable: false, minimizable: false, maximizable: false, fullscreenable: false, title: 'iSweep 设置' }, 'settings')
      settings.on('closed', () => (settings = undefined))
    }
    /** A menu command for the main window. While the access card is up the window is put back first. */
    const tell = (command: MenuCommand) => () => {
      if (!mainWindow) return
      if (!mainWindow.isVisible()) guide.close()
      mainWindow.show()
      mainWindow.webContents.send('menu', command)
    }
    Menu.setApplicationMenu(
      Menu.buildFromTemplate([
        {
          label: 'iSweep',
          submenu: [
            { role: 'about', label: '关于 iSweep' },
            { type: 'separator' },
            { label: '设置…', accelerator: 'Command+,', click: openSettings },
            { type: 'separator' },
            { role: 'hide', label: '隐藏 iSweep' },
            { role: 'hideOthers', label: '隐藏其他' },
            { role: 'unhide', label: '全部显示' },
            { type: 'separator' },
            { role: 'quit', label: '退出 iSweep' },
          ],
        },
        {
          // Every action in the toolbar is here too, with a key of its own.
          label: '文件',
          submenu: [
            { label: '开始分析', accelerator: 'Command+R', click: tell('analyze') },
            { label: '取消分析', accelerator: 'Command+.', click: tell('cancel') },
            { type: 'separator' },
            // Not Command+A: that selects text, which the paths on screen can be.
            { label: '全选可清理的', accelerator: 'Shift+Command+A', click: tell('pickAll') },
            { label: '清理勾选的项…', accelerator: 'Command+Backspace', click: tell('clean') },
            { type: 'separator' },
            { role: 'close', label: '关闭窗口' },
          ],
        },
        { role: 'editMenu' },
        {
          label: '显示',
          submenu: [
            { label: '空间', accelerator: 'Command+1', click: tell('space') },
            { label: '后台项', accelerator: 'Command+2', click: tell('background') },
            { label: '记录', accelerator: 'Command+3', click: tell('log') },
            { type: 'separator' },
            { label: '返回', accelerator: 'Command+[', click: tell('back') },
          ],
        },
        { role: 'windowMenu' },
      ]),
    )

    open()
    // Coming back to iSweep while the access card is up puts the card away and brings the window back.
    const back = () => {
      if (!mainWindow) return open()
      if (!mainWindow.isVisible()) guide.close()
      mainWindow.focus()
    }
    app.on('activate', back)
    app.on('second-instance', back)
  })
  // Standard Mac behaviour: closing the window leaves the app in the Dock.
  app.on('window-all-closed', () => {})
}
