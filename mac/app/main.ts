import { app, BrowserWindow, Menu, shell } from 'electron'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { readOnly, run } from '../engine/agents.ts'
import { registerGuide } from './guide.ts'
import { registerIpc } from './ipc.ts'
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
    const guide = registerGuide(() => mainWindow, busy)
    const openSettings = () => mainWindow?.webContents.send('menu:settings')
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
        { role: 'editMenu' },
        { role: 'windowMenu' },
      ]),
    )

    open()
    app.on('activate', () => {
      if (!mainWindow) open()
    })
    app.on('second-instance', () => mainWindow?.focus())
  })
  // Standard Mac behaviour: closing the window leaves the app in the Dock.
  app.on('window-all-closed', () => {})
}
