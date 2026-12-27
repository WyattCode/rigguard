// Puts a built iSweep.app into a disk image with a shortcut to Applications, the usual way to hand out a Mac app.
// Run on its own to make the image from the app that is already in release/mac.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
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
    execFileSync('/usr/bin/hdiutil', ['create', '-volname', 'iSweep', '-srcfolder', stage, '-fs', 'HFS+', '-format', 'UDZO', '-ov', out], { stdio: 'inherit' })
  } finally {
    rmSync(stage, { recursive: true, force: true })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('../..', import.meta.url))
  const { version } = JSON.parse(readFileSync(join(root, 'mac/package.json'), 'utf8'))
  const out = join(root, `release/mac/iSweep-${version}-mac-arm64.dmg`)
  dmg(join(root, 'release/mac/mac-arm64/iSweep.app'), out)
  console.log(out)
}
