import { flushSync } from 'react-dom'
import { still } from './glass'

/**
 * Changes what is on the page while the old page leaves one way and the new one arrives from the other.
 * A page further along the tab bar, and anything that is opened, comes from the right; the way back leads the other way.
 * The change is made whether or not the motion runs: nothing may depend on an animation.
 */
export function glide(way: 'on' | 'back', change: () => void) {
  const html = document.documentElement
  html.dataset.way = way
  if (still() || document.hidden || !document.startViewTransition) return change()
  html.dataset.glide = ''
  const run = document.startViewTransition(() => flushSync(change))
  // A second change cuts the first short; that is not an error.
  run.ready.catch(() => {})
  void run.finished.catch(() => {}).then(() => {
    if (run === latest) delete html.dataset.glide
  })
  latest = run
}
let latest: ViewTransition | undefined
