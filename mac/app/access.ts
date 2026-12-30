// Full Disk Access: whether it works now, what is remembered of it, and the two repairs iSweep can make
// itself. The window passes no arguments to any of these: every command and path is fixed here.
import { app, ipcMain } from 'electron'
import { execFile } from 'node:child_process'
import { accessSync, constants, opendirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parse, past, spot, type Grant, type Past, type Spot } from '../shared/grant.ts'

/** Set when the app is built. Not app.getVersion(): run from source, that is Electron's version. */
declare const __VERSION__: string

/** The id in mac/electron-builder.json. Written out, so a development run can never reset Electron's own entry. */
const BUNDLE_ID = 'com.wyattcode.isweep'

/** `home` is the folder whose Trash is tried; `record` is where the memory is kept. */
export function registerAccess(home: string, record: string): { old: () => boolean } {
  const version = __VERSION__
  const read = () => {
    try {
      return parse(readFileSync(record, 'utf8'))
    } catch {
      return null
    }
  }
  const write = (grant: Grant) => {
    try {
      writeFileSync(record, JSON.stringify(grant))
    } catch {
      // Not being able to remember costs a clearer message next time, nothing else.
    }
    return grant
  }
  /** iSweep's own folder is older than this run: an earlier version was used here. */
  const returning = () => {
    try {
      return statSync(app.getPath('userData')).birthtimeMs < Date.now() - process.uptime() * 1000 - 60_000
    } catch {
      return false
    }
  }
  let grant = read() ?? write({ had: false, version, returning: returning() })
  /** The old entry was removed in this run, so the list in System Settings has no iSweep in it. */
  let cleared = false

  ipcMain.handle('fda', () => {
    try {
      // The first entry is enough to know; the Trash can hold a great many.
      const dir = opendirSync(join(home, '.Trash'))
      try {
        dir.readSync()
      } finally {
        dir.closeSync()
      }
      if (!grant.had || grant.version !== version) grant = write({ ...grant, had: true, version })
      return true
    } catch (e) {
      return (e as NodeJS.ErrnoException).code === 'EPERM' ? false : null
    }
  })
  ipcMain.handle('fda:past', (): Past => past(grant, version))
  // Removes iSweep's own entry from Full Disk Access, so it can be added again as the build it is now.
  // Needs no password. Only the packaged app has an entry of its own to remove.
  ipcMain.handle(
    'fda:reset',
    () =>
      new Promise<boolean>((done) => {
        if (!app.isPackaged) return done(false)
        execFile('/usr/bin/tccutil', ['reset', 'SystemPolicyAllFiles', BUNDLE_ID], { timeout: 5000 }, (error) => {
          cleared = !error
          done(!error)
        })
      }),
  )

  // iSweep.app, or Electron.app when run from source.
  const bundle = resolve(process.execPath, '../../..')
  ipcMain.handle('place', (): Spot => {
    if (!app.isPackaged) return 'applications'
    let writable = true
    try {
      accessSync(bundle, constants.W_OK)
    } catch {
      writable = false
    }
    return spot(app.isInApplicationsFolder(), writable)
  })
  // Moves the app and starts it again from there. An older copy that is not running goes to the Trash.
  ipcMain.handle('place:move', () => {
    if (!app.isPackaged) return false
    try {
      return app.moveToApplicationsFolder()
    } catch {
      return false
    }
  })

  return { old: () => past(grant, version) !== 'never' && !cleared }
}
