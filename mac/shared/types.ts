export type CategoryId = 'dev' | 'apps' | 'personal' | 'cache' | 'trash'

/** ok: fully read. partial: some folders refused. denied: nothing readable. timeout: stopped early. absent: not there. */
export type ReadState = 'ok' | 'partial' | 'denied' | 'timeout' | 'absent'

export interface Part {
  name: string
  bytes: number
  state: ReadState
}

export interface Category {
  id: CategoryId
  bytes: number
  state: ReadState
  parts: Part[]
}

export interface Disk {
  total: number
  free: number
}

export interface SpaceResult extends Disk {
  categories: Category[]
  /** Used space the categories do not explain. */
  other: number
  /** Categories add up to more than is used (APFS shares blocks between copies). */
  overlap: boolean
}

export type Scope = 'user' | 'globalAgent' | 'daemon' | 'embedded'
export type RunState = 'running' | 'idle' | 'notLoaded' | 'disabled' | 'unknown'
export type Group = 'closable' | 'look' | 'keep'

export interface BackgroundItem {
  id: string
  name: string
  what: string
  note: string
  label: string
  file: string
  /** What it runs, with the home folder written as ~. */
  program?: string
  scope: Scope
  state: RunState
  group: Group
  orphan: boolean
  /** Only the user's own agents can be closed, and only when they are not on the keep list. */
  canClose: boolean
}

export type CleanId = 'logs' | 'browser' | 'devcache' | 'simulators' | 'leftovers' | 'trash'

export interface CleanItem {
  id: CleanId
  bytes: number
  count: number
  state: ReadState
  /** For leftover start-up files: exactly which ones would be moved. */
  startup?: { name: string; file: string }[]
}

export interface CleanOutcome {
  id: CleanId
  freed: number
  /** Entries that could not be removed. */
  failed: number
  /** Items moved to the Trash instead of deleted. */
  moved?: number
  /** Where the moved items were, so they can be put back by hand. */
  files?: string[]
}

export interface CleanResult {
  outcomes: CleanOutcome[]
  /** False when the change was made but could not be written to the record. */
  recorded: boolean
}

export interface Change {
  name: string
  /** The identifier, to tell apart two parts of one program. */
  label?: string
  ok: boolean
  message: string
}

export type Entry =
  | {
      kind: 'close'
      id: string
      at: number
      name: string
      label: string
      file: string
      /** What was there before, so restoring does not depend on anything read later. */
      wasLoaded: boolean
      status: 'pending' | 'closed' | 'failed' | 'restored'
    }
  | {
      kind: 'clean'
      id: string
      at: number
      outcomes: CleanOutcome[]
      /** Written before anything is deleted; still set if the clean never finished. */
      unfinished?: boolean
      /** The start-up files that were going to be moved. */
      files?: string[]
    }

export interface BackgroundList {
  items: BackgroundItem[]
  /** Folders that could not be read; the list may be missing entries. */
  unreadable: string[]
}

export type SettingsPane = 'loginItems' | 'fullDisk'

export interface Api {
  version: string
  disk(): Promise<Disk>
  analyze(): Promise<SpaceResult>
  onProgress(cb: (done: CategoryId) => void): () => void
  background(): Promise<BackgroundList>
  close(itemIds: string[]): Promise<Change[]>
  cleanScan(): Promise<CleanItem[]>
  clean(ids: CleanId[]): Promise<CleanResult>
  records(): Promise<Entry[]>
  restore(entryId: string): Promise<Change>
  fullDiskAccess(): Promise<boolean | null>
  openSettings(pane: SettingsPane): Promise<void>
  reveal(id: string): Promise<void>
  onOpenSettingsMenu(cb: () => void): () => void
}
