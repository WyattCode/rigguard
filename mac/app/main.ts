import { app, BrowserWindow, Menu, shell } from 'electron'
import { homedir, userInfo } from 'node:os'
import { join } from 'node:path'
import { readOnly, run } from '../engine/agents.ts'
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
    registerIpc({
      home,
      library: fake ? join(fake, 'MachineLibrary') : '/Library',
      appDirs: [fake ? join(fake, 'MachineApplications') : '/Applications', join(home, 'Applications')],
      uid: userInfo().uid,
      records: fake ? join(fake, 'records.json') : join(app.getPath('userData'), 'records.json'),
      sandbox: !!fake,
      run: fake ? readOnly : run,
      trash: (path) => shell.trashItem(path),
    })

    const openSettings = () => BrowserWindow.getAllWindows()[0]?.webContents.send('menu:settings')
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

    createWindow()
    app.on('activate', () => {
      if (!BrowserWindow.getAllWindows().length) createWindow()
    })
  })
  app.on('second-instance', () => BrowserWindow.getAllWindows()[0]?.focus())
  // Standard Mac behaviour: closing the window leaves the app in the Dock.
  app.on('window-all-closed', () => {})
}
