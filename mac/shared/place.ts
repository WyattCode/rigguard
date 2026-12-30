// Where the access card goes, and what it says, given System Settings' windows.
import type { GuideStep } from './types.ts'

export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

/** Which side of System Settings the card is on, so it can point back at it. */
export type Side = 'right' | 'left' | 'below' | 'over'

const GAP = 12
const EDGE = 8

/**
 * Beside System Settings, so nothing in it is covered: the + button sits at the bottom of the list.
 * Right of the window, else left of it, else below. With no room anywhere it covers the window's
 * right end, which leaves the + button, at the left of the list, in view.
 */
export function placeCard(settings: Rect, card: { width: number; height: number }, area: Rect): { x: number; y: number; side: Side } {
  const within = (value: number, low: number, high: number) => Math.round(Math.max(low, Math.min(value, high)))
  const left = area.x + EDGE
  const right = area.x + area.width - card.width - EDGE
  const top = area.y + EDGE
  const bottom = area.y + area.height - card.height - EDGE
  // Level with the bottom of the window, where the list's buttons are.
  const level = within(settings.y + settings.height - card.height, top, bottom)
  if (settings.x + settings.width + GAP <= right) return { x: within(settings.x + settings.width + GAP, left, right), y: level, side: 'right' }
  if (settings.x - GAP - card.width >= left) return { x: within(settings.x - GAP - card.width, left, right), y: level, side: 'left' }
  const below = settings.y + settings.height + GAP
  const x = within(settings.x + settings.width - card.width, left, right)
  return below <= bottom ? { x, y: within(below, top, bottom), side: 'below' } : { x, y: level, side: 'over' }
}

/** One rectangle around all of System Settings' windows: the file picker reaches past the main one. */
export function around(windows: Rect[]): Rect {
  const x = Math.min(...windows.map((w) => w.x))
  const y = Math.min(...windows.map((w) => w.y))
  return { x, y, width: Math.max(...windows.map((w) => w.x + w.width)) - x, height: Math.max(...windows.map((w) => w.y + w.height)) - y }
}

/**
 * Which step System Settings is on, told from its windows alone: their titles would need screen
 * recording permission. Sizes are the ones macOS 27.3 uses. The main window is wider than any of its
 * dialogs, and the file picker is the one on the modal layer (8).
 */
export function stepFrom(windows: (Rect & { layer: number })[]): GuideStep {
  const dialogs = windows.filter((w) => w.layer === 0 && w.width < 640)
  // The narrow alerts sit on top of whatever else is open: password (354 high), then quit (155 high).
  const alert = dialogs.find((w) => w.width <= 300)
  if (alert) return alert.height < 230 ? 'quit' : 'password'
  if (windows.some((w) => w.layer === 8)) return 'picker'
  // "Choose folders instead" is 284 high; the warning that lists your data is 509 while loading, then 742.
  if (dialogs.length) return dialogs.some((w) => w.height >= 390) ? 'confirm' : 'bypass'
  return 'list'
}
