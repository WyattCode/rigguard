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
  scope: Scope
  state: RunState
  group: Group
  orphan: boolean
}

export interface BackgroundList {
  items: BackgroundItem[]
  /** Folders that could not be read; the list may be missing entries. */
  unreadable: string[]
}

export type SettingsPane = 'loginItems' | 'fullDisk'

export interface Api {
  disk(): Promise<Disk>
  analyze(): Promise<SpaceResult>
  onProgress(cb: (done: CategoryId) => void): () => void
  background(): Promise<BackgroundList>
  fullDiskAccess(): Promise<boolean | null>
  openSettings(pane: SettingsPane): Promise<void>
  reveal(id: string): Promise<void>
  onOpenSettingsMenu(cb: () => void): () => void
}
