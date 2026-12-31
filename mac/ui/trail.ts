import type { BlockId } from './layout'

export type PageId = 'space' | 'background' | 'log'

/** What can be opened on the first page: what the analysis came to (`list`), the list of what is biggest, one of the things in it, or the folders a clean is made of. */
export type Drill = BlockId | 'list' | 'big' | 'pick:devcache' | 'pick:browser'

/** Somewhere one can be: a page of the tab bar, or something opened on the first one. Reading and cleaning are not places: they go on wherever one is. */
export interface Place {
  page: PageId
  drill?: Drill
}

/** Where one has been, and which of those places is up. Back and forward walk along it, as in a browser or in System Settings. */
export interface Trail {
  list: Place[]
  at: number
}

export const START: Trail = { list: [{ page: 'space' }], at: 0 }
export const here = (t: Trail): Place => t.list[t.at]
const same = (a: Place, b: Place) => a.page === b.page && a.drill === b.drill

/** Goes somewhere new. What was ahead is forgotten; going where one already is changes nothing. */
export function visit(t: Trail, to: Place): Trail {
  if (same(here(t), to)) return t
  const list = [...t.list.slice(0, t.at + 1), to].slice(-50)
  return { list, at: list.length - 1 }
}

export const canStep = (t: Trail, by: -1 | 1) => t.at + by >= 0 && t.at + by < t.list.length
export const step = (t: Trail, by: -1 | 1): Trail => (canStep(t, by) ? { ...t, at: t.at + by } : t)

export const HOME: Place = { page: 'space' }
export const LIST: Place = { page: 'space', drill: 'list' }

/** A name in the tab bar: back to where one was on that page, down to its list. Pressed on the page itself it leads to the first page. */
export function tab(t: Trail, page: PageId): Trail {
  const last = here(t).page === page ? undefined : t.list.slice(0, t.at + 1).reverse().find((p) => p.page === page)
  return visit(t, last?.drill ? { page, drill: 'list' } : { page })
}

/** A new analysis: the categories of the old one can no longer be opened, so back and forward pass them by. */
export const closeCategories = (t: Trail) => shut(t, LIST)
/** There is no list any more either. */
export const closeList = (t: Trail) => shut(t, HOME)

function shut(t: Trail, to: Place): Trail {
  const list: Place[] = []
  let at = 0
  t.list.forEach((place, i) => {
    const plain: Place = place.drill ? to : { page: place.page }
    if (!list.length || !same(list[list.length - 1], plain)) list.push(plain)
    if (i === t.at) at = list.length - 1
  })
  return { list, at }
}
