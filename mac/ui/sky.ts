import { useSyncExternalStore } from 'react'
import type { CleanId } from '../shared/types'
import type { IconName } from './Icon'

/** Something that can be cleaned, as a sandbag. */
export interface Bag {
  id: CleanId
  name: string
  bytes: number
  /** What is said when it is pointed at. */
  text: string
  on: boolean
}

/** A program that runs in the background, as a balloon of its own. */
export interface Flyer {
  id: string
  /** Its icon as a data URL, and the letter that stands in for it. */
  icon: string
  letter: string
  name: string
  text: string
}

/** What is in the picture. `alt`: how high the balloon is, 0 on the ground, 1 above the clouds. */
export interface Picture {
  alt: number
  fog?: boolean
  bags?: Bag[]
  /** A sandbag that is gone was let go, and falls. */
  falls?: boolean
  fleet?: Flyer[]
  /** The last few cleans, oldest first: each took the balloon up a stretch. */
  trail?: string[]
}

/** How things stand, in one figure. */
export interface Standing {
  icon: IconName | 'spin'
  ok?: boolean
  text: string
  cap: string
  fig: { bytes: number; rise?: number } | { count: number; unit: string } | null
  line: string
}

export interface Sky {
  now?: Standing
  picture: Picture
  /** A sandbag or a balloon was clicked. Everything it does can also be done in the list. */
  press?: (id: string) => void
}

// Kept outside the pages: they come and go, and the picture travels on from where it was.
let sky: Sky = { picture: { alt: 0, fog: true } }
const readers = new Set<() => void>()
export const paint = (next: Sky) => {
  sky = next
  for (const read of readers) read()
}
export const useSky = () =>
  useSyncExternalStore(
    (read) => (readers.add(read), () => void readers.delete(read)),
    () => sky,
  )
