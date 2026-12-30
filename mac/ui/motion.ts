import { flushSync } from 'react-dom'
import { still } from './glass'

/**
 * Changes what is on the page while the old page leaves one way and the new one arrives from the other.
 * `whole`: another tab. Otherwise only the column changes, and the ring beside it moves on by itself.
 * The change is made whether or not the motion runs: nothing may depend on an animation.
 */
export function glide(way: 'on' | 'back', whole: boolean, change: () => void) {
  const html = document.documentElement
  html.dataset.way = way
  if (still() || document.hidden || !document.startViewTransition) return change()
  const kind = whole ? 'page' : 'column'
  html.dataset.glide = kind
  const run = document.startViewTransition(() => flushSync(change))
  // A second change cuts the first short; that is not an error.
  run.ready.catch(() => {})
  void run.finished.catch(() => {}).then(() => {
    if (run === latest) delete html.dataset.glide
  })
  latest = run
}
let latest: ViewTransition | undefined
