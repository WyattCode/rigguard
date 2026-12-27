// Closing and restoring the user's own launch agents. The plist file is never edited or deleted.
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import type { Change, Entry } from '../shared/types.ts'
import { parseDisabled, parseList, type Run } from './agents.ts'
import { readRecords, saveRecord } from './records.ts'

export interface ToggleOptions {
  uid: number
  run: Run
  records: string
}

type CloseEntry = Extract<Entry, { kind: 'close' }>

const LABEL = /^[\w.@-]+( [\w.@-]+)*$/

/** Throws when the state cannot be read; nothing may be changed then. */
function read(label: string, { uid, run }: ToggleOptions) {
  return {
    disabled: parseDisabled(run('/bin/launchctl', ['print-disabled', `gui/${uid}`])).has(label),
    loaded: parseList(run('/bin/launchctl', ['list'])).has(label),
  }
}

/** Failures are not reported by the command itself; the state is read back instead. */
function launchctl(args: string[], { run }: ToggleOptions) {
  try {
    run('/bin/launchctl', args)
  } catch {
    // Checked by the caller through read().
  }
}

export function closeAgent(item: { label: string; file: string; name: string }, options: ToggleOptions): Change {
  const fail = (message: string): Change => ({ name: item.name, ok: false, message })
  if (!LABEL.test(item.label)) return fail('标识异常，没有改动')
  let before
  try {
    before = read(item.label, options)
  } catch {
    return fail('读不到原来的状态，没有改动')
  }
  if (before.disabled) return fail('它已经是关闭状态')

  const entry: CloseEntry = { kind: 'close', id: randomUUID(), at: Date.now(), name: item.name, label: item.label, file: item.file, wasLoaded: before.loaded, status: 'pending' }
  // The way back is written down before anything changes.
  saveRecord(options.records, entry)

  const target = `gui/${options.uid}/${item.label}`
  launchctl(['disable', target], options)
  if (before.loaded) launchctl(['bootout', target], options)

  let after
  try {
    after = read(item.label, options)
  } catch {
    return fail('已执行，但读不到结果。可以在“记录”里恢复')
  }
  const ok = after.disabled && !after.loaded
  // Nothing changed at all: there is nothing to restore.
  const untouched = !after.disabled && after.loaded === before.loaded
  saveRecord(options.records, { ...entry, status: ok ? 'closed' : untouched ? 'failed' : 'pending' })
  if (ok) return { name: item.name, ok, message: '已关闭，复查确认' }
  return fail(untouched ? '没有生效' : '只生效了一部分，可以在“记录”里恢复')
}

export function restoreAgent(entryId: string, options: ToggleOptions): Change {
  const entry = readRecords(options.records).find((e): e is CloseEntry => e.id === entryId && e.kind === 'close')
  if (!entry || !LABEL.test(entry.label)) return { name: '', ok: false, message: '找不到这条记录' }
  const fail = (message: string): Change => ({ name: entry.name, ok: false, message })
  if (entry.wasLoaded && !existsSync(entry.file)) return fail('它的配置文件已经不在了')

  launchctl(['enable', `gui/${options.uid}/${entry.label}`], options)
  if (entry.wasLoaded) launchctl(['bootstrap', `gui/${options.uid}`, entry.file], options)

  let after
  try {
    after = read(entry.label, options)
  } catch {
    return fail('已执行，但读不到结果')
  }
  if (after.disabled) return fail('复查时它仍是关闭状态')
  if (entry.wasLoaded && !after.loaded) return fail('已允许运行，但没有重新启动；下次登录时再看')
  saveRecord(options.records, { ...entry, status: 'restored' })
  return { name: entry.name, ok: true, message: '已恢复，复查确认' }
}
