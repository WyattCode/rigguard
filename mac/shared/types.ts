import type { Past, Spot } from './grant.ts'

export type CategoryId = 'dev' | 'apps' | 'personal' | 'cache' | 'trash'

/** ok: fully read. partial: some folders refused. denied: nothing readable. timeout: stopped early. absent: not there. */
export type ReadState = 'ok' | 'partial' | 'denied' | 'timeout' | 'absent'

export interface Part {
  name: string
  bytes: number
  state: ReadState
  /** What it is made of, largest first, when that is worth showing. */
  inside?: Inner[]
}

export interface Inner extends Omit<Part, 'inside'> {
  /** The folder, below the home folder. A clean says by folder what it takes. */
  key: string
}

/** How much of something was, or would be, deleted from one folder. */
export interface Share {
  key: string
  bytes: number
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
  /** An entry from an earlier build may still be in the list: switched on, and of no use. */
  old: boolean
}

/**
 * What System Settings is asking for right now, in the order macOS 27.3 asks: add the app to the list
 * (or pick it in the file picker), bypass protection, confirm the warning, password, quit and reopen.
 */
export type GuideStep = 'list' | 'picker' | 'bypass' | 'confirm' | 'password' | 'quit'

/** Where the access card stands, and which step it should be talking about. */
export interface GuidePlace {
  side: 'right' | 'left' | 'below' | 'over'
  step: GuideStep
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
  /** With `done`: what the category is made of, largest first. */
  parts?: Part[]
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
  /** The .app it belongs to, when one is on disk; its icon stands for the row. */
  app?: string
  /** What it runs, with the home folder written as ~. */
  program?: string
  scope: Scope
  state: RunState
  group: Group
  orphan: boolean
  /** On the list of things never suggested for closing. */
  keep: boolean
  /** Only the user's own agents can be closed, and only when they are not on the keep list. */
  canClose: boolean
}

export type CleanId = 'logs' | 'browser' | 'devcache' | 'simulators' | 'leftovers' | 'trash'

export interface CleanItem {
  id: CleanId
  bytes: number
  count: number
  state: ReadState
  /** Which folders it is in, for what is also shown folder by folder. */
  from?: Share[]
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
  /** Which folders it was deleted from. Not kept in the record. */
  from?: Share[]
}

export interface CleanResult {
  outcomes: CleanOutcome[]
  /** False when the change was made but could not be written to the record. */
  recorded: boolean
}

/** A clean that is under way, for a window that was opened after it began. */
export interface Running {
  items: CleanItem[]
  picked: CleanId[]
  skip: string[]
  /** What is finished so far. */
  outcomes: CleanOutcome[]
  /** The disk before anything was deleted. */
  before: Disk
  /** Quitting was asked for before this window could put the question. */
  leaving: boolean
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

/** What the menu bar can ask the main window to do; every action on a page is also a menu command. `quit`: asked for during a clean. */
export type MenuCommand = 'analyze' | 'cancel' | 'pickAll' | 'clean' | 'back' | 'forward' | 'quit' | 'space' | 'background' | 'log'

/** The appearance chosen in Settings. */
export type Look = 'system' | 'light' | 'dark'

/** A folder iSweep will open in Finder for a look; the main process knows where each one is. */
export type Place = 'apps' | 'personal' | 'simulators'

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
  /** `skip`: folders, by the key they have in `from`, that are to stay. It can only make a clean smaller. */
  clean(ids: CleanId[], skip: string[]): Promise<CleanResult>
  /** Each thing of a running clean, as it is finished. */
  onCleaned(cb: (outcome: CleanOutcome) => void): () => void
  /** The clean that is under way, if there is one. From then on this window hears of its progress too. */
  runningClean(): Promise<Running | null>
  /** Resolves with what the clean under way comes to. */
  joinClean(): Promise<CleanResult>
  /** `sure`: the person has said so. Without that a running clean is asked about first. */
  quit(sure: boolean): Promise<void>
  records(): Promise<Entry[]>
  restore(entryId: string): Promise<Change>
  fullDiskAccess(): Promise<boolean | null>
  /** Why the permission is missing, as far as iSweep remembers. */
  accessPast(): Promise<Past>
  /** Removes iSweep's entry from an earlier build from Full Disk Access. Resolves false when it could not. */
  resetAccess(): Promise<boolean>
  /** Where iSweep.app is running from. */
  place(): Promise<Spot>
  /** Moves iSweep to Applications and starts it there. Resolves false when it stayed where it was. */
  moveToApplications(): Promise<boolean>
  openSettings(pane: SettingsPane): Promise<void>
  /** Opens iSweep's own Settings window. */
  openPreferences(): Promise<void>
  reveal(id: string): Promise<void>
  /** Opens one of the read-only places in Finder. */
  show(place: Place): Promise<void>
  /** The icon of the item's app as a data URL; empty when there is none. */
  icon(id: string): Promise<string>
  onMenu(cb: (command: MenuCommand) => void): () => void
  look(): Promise<Look>
  setLook(look: Look): Promise<void>
  /** Opens the small window that walks through granting Full Disk Access. */
  openAccessGuide(): Promise<void>
  closeAccessGuide(): Promise<void>
  guideInfo(): Promise<GuideInfo>
  guidePlace(): Promise<GuidePlace>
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
