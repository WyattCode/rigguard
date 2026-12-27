// Switches built into the Electron binary. Left on, any program could run its own code as iSweep
// and borrow whatever access the person gave iSweep. Wire format: a sentinel, a version byte,
// a length byte, then one character per switch ('0' off, '1' on).
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const SENTINEL = 'dL7pKGdnNz796PbbjQWNKmHXBZaB9tsX'
export const WANTED = {
  0: '0', // RunAsNode
  2: '0', // NODE_OPTIONS
  3: '0', // --inspect
  4: '1', // the packaged code must match the hash in Info.plist
  5: '1', // load code from app.asar only
}

export const framework = (app) => join(app, 'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework')

/** Every copy of the switches in the binary, as strings. */
export function read(app) {
  const binary = readFileSync(framework(app))
  const found = []
  for (let at = binary.indexOf(SENTINEL); at >= 0; at = binary.indexOf(SENTINEL, at + 1)) {
    const start = at + SENTINEL.length + 2
    found.push(binary.subarray(start, start + binary[start - 1]).toString('latin1'))
  }
  return found
}

export function harden(app) {
  const file = framework(app)
  const binary = readFileSync(file)
  let copies = 0
  for (let at = binary.indexOf(SENTINEL); at >= 0; at = binary.indexOf(SENTINEL, at + 1)) {
    const [version, length] = [binary[at + SENTINEL.length], binary[at + SENTINEL.length + 1]]
    if (version !== 1) throw new Error(`unknown fuse version ${version}`)
    const start = at + SENTINEL.length + 2
    for (const [index, value] of Object.entries(WANTED)) {
      const current = String.fromCharCode(binary[start + Number(index)])
      if (Number(index) >= length || (current !== '0' && current !== '1')) throw new Error(`fuse ${index} is not available`)
      binary[start + Number(index)] = value.charCodeAt(0)
    }
    copies++
  }
  if (!copies) throw new Error('fuses not found')
  writeFileSync(file, binary)
}
