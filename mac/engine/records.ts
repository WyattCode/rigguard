// The list of changes iSweep has made. It is what restoring works from.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import type { Entry } from '../shared/types.ts'

export function readRecords(file: string): Entry[] {
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return []
    throw e
  }
  // A damaged file throws, so nothing gets changed and the file is not overwritten.
  const list = JSON.parse(text) as Entry[]
  if (!Array.isArray(list)) throw new Error('记录文件已损坏')
  return list
}

/** Adds or replaces one entry. Written beside the file and renamed, so a crash cannot leave half a file. */
export function saveRecord(file: string, entry: Entry): void {
  const list = readRecords(file)
  const at = list.findIndex((e) => e.id === entry.id)
  if (at < 0) list.push(entry)
  else list[at] = entry
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, JSON.stringify(list, null, 2))
  renameSync(`${file}.tmp`, file)
}
