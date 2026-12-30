import { ipcMain, nativeTheme } from 'electron'
import { readFileSync, writeFileSync } from 'node:fs'
import type { Look } from '../shared/types.ts'

const LOOKS: Look[] = ['system', 'light', 'dark']

/** The appearance chosen in Settings. In a file of its own: if it is damaged, nothing else is lost with it. */
export function registerLook(file: string) {
  let look: Look = 'system'
  try {
    const kept = JSON.parse(readFileSync(file, 'utf8')).look
    if (LOOKS.includes(kept)) look = kept
  } catch {
    // Never chosen, or unreadable: follow the system.
  }
  nativeTheme.themeSource = look
  ipcMain.handle('look', () => look)
  ipcMain.handle('look:set', (_e, next: Look) => {
    if (!LOOKS.includes(next)) return
    look = next
    nativeTheme.themeSource = next
    try {
      writeFileSync(file, JSON.stringify({ look }))
    } catch {
      // It still holds until iSweep is quit.
    }
  })
}
