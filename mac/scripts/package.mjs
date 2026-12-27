// Builds iSweep.app, zips it and puts it in a disk image. Signed ad hoc only: there is no Developer ID certificate, so no notarization.
import { execFileSync } from 'node:child_process'
import { readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { dmg } from './dmg.mjs'
import { harden } from './fuses.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const sh = (cmd, args) => execFileSync(cmd, args, { cwd: root, stdio: 'inherit' })
const { version } = JSON.parse(readFileSync(join(root, 'mac/package.json'), 'utf8'))
const electron = readFileSync(join(root, 'mac/node_modules/electron/dist/version'), 'utf8').trim()
const app = join(root, 'release/mac/mac-arm64/iSweep.app')
const zip = join(root, `release/mac/iSweep-${version}-mac-arm64.zip`)

sh(process.execPath, ['mac/scripts/build.mjs'])
rmSync(join(root, 'release/mac'), { recursive: true, force: true })
sh('node_modules/.bin/electron-builder', ['--mac', '--config', 'mac/electron-builder.json', `-c.electronVersion=${electron}`, '--publish', 'never'])
// Before signing: this edits the Electron binary.
harden(app)
// The hardened runtime keeps other programs from loading their own code into iSweep.
sh('/usr/bin/codesign', ['--force', '--deep', '--options', 'runtime', '--entitlements', 'mac/build/entitlements.plist', '--sign', '-', app])
sh('/usr/bin/codesign', ['--verify', '--deep', '--strict', app])
// No resource forks or extended attributes: they can carry details of the build machine.
sh('/usr/bin/ditto', ['-c', '-k', '--keepParent', '--norsrc', '--noextattr', app, zip])
const image = zip.replace(/\.zip$/, '.dmg')
dmg(app, image)
console.log(zip)
console.log(image)
