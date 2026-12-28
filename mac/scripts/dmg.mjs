// Puts a built iSweep.app into a disk image with a shortcut to Applications, the usual way to hand out a Mac app.
// Run on its own to make the image from the app that is already in release/mac.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export function dmg(app, out) {
  const stage = mkdtempSync(join(tmpdir(), 'isweep-dmg-'))
  try {
    // No resource forks or extended attributes: they can carry details of the build machine.
    // macOS still stamps every file it writes with com.apple.provenance, which cannot be removed; it names no user or path.
    execFileSync('/usr/bin/ditto', ['--norsrc', '--noextattr', app, join(stage, 'iSweep.app')])
    symlinkSync('/Applications', join(stage, 'Applications'))
    rmSync(out, { force: true })
    try {
      // The current tool. It makes an APFS image, which every macOS that can run iSweep opens.
      execFileSync('/usr/sbin/diskutil', ['image', 'create', 'from', '--format', 'UDZO', '--volumeName', 'iSweep', stage, out], { stdio: 'pipe' })
    } catch {
      // An older macOS on the build machine: diskutil cannot make images there, and hdiutil is not yet deprecated.
      rmSync(out, { force: true })
      execFileSync('/usr/bin/hdiutil', ['create', '-volname', 'iSweep', '-srcfolder', stage, '-fs', 'HFS+', '-format', 'UDZO', '-ov', out], { stdio: 'inherit' })
    }
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

/** The version the app itself reports, so the image is named after what is inside it. */
export const versionOf = (app) => {
  const info = execFileSync('/usr/bin/plutil', ['-extract', 'CFBundleShortVersionString', 'raw', join(app, 'Contents/Info.plist')], { encoding: 'utf8' })
  return info.trim()
}

// Compared as real paths: the script may be reached through a link.
if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const app = join(root, 'release/mac/mac-arm64/iSweep.app')
  const out = join(root, `release/mac/iSweep-${versionOf(app)}-mac-arm64.dmg`)
  dmg(app, out)
  console.log(out)
}
