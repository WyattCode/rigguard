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

/** What the access guide needs to know about this Mac and this app. */
export interface GuideInfo {
  /** macOS 27.3 or later: the app is added with "+", not dropped on the list. */
  plus: boolean
  /** The app icon as a data URL; empty when it could not be read. */
  icon: string
  name: string
}

/** How far a running analysis has got in one category. */
export interface ScanProgress {
  id: CategoryId
  /** Size read so far in this category. */
  bytes: number
  /** The part being read, for example 模拟器数据. */
  part?: string
  /** The category is finished; `bytes` is its size. */
  done?: boolean
  /** With `done`: whether all of it was read. */
  state?: ReadState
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

export type SettingsPane = 'loginItems'

export interface Api {
  version: string
  disk(): Promise<Disk>
  /** Resolves with nothing when the analysis was stopped before it finished. */
  analyze(): Promise<SpaceResult | null>
  /** Stops a running analysis. */
  cancelAnalysis(): Promise<void>
  onProgress(cb: (progress: ScanProgress) => void): () => void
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
  /** Opens the small window that walks through granting Full Disk Access. */
  openAccessGuide(): Promise<void>
  closeAccessGuide(): Promise<void>
  guideInfo(): Promise<GuideInfo>
  /** Opens System Settings at Full Disk Access, or as near as macOS allows. */
  openAccessSettings(): Promise<void>
  revealApp(): Promise<void>
  /** Starts dragging iSweep.app itself. Call from a dragstart handler. */
  dragApp(): void
  /** Tells the main window that access has changed. */
  accessGranted(): Promise<void>
  /** Quits and starts again. Resolves false, and does nothing, while a change is being made. */
  relaunch(): Promise<boolean>
  onAccessChanged(cb: () => void): () => void
}
