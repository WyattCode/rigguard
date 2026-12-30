import type { KeyboardEvent } from 'react'

/** A key held down presses a button once. What it opened, closed or ticked would otherwise be undone by the next repeat. */
export const once = (e: KeyboardEvent) => {
  if (e.repeat) e.preventDefault()
}

/**
 * For a button that takes itself off the page when pressed: the keyboard goes to the button beside it,
 * or to the first one on the page, and not back to the top of the window.
 * `when`: what the button started, if it only goes away after that.
 */
export async function handOver(from: HTMLElement, when?: Promise<unknown>) {
  // Looked up now: once the button is gone it has nothing around it.
  const places = [from.closest('.grp'), from.closest('.col, .scol'), from.closest('.frame')]
  await when
  // Two frames: a change that came from outside a click is drawn a moment later.
  await new Promise((drawn) => requestAnimationFrame(() => requestAnimationFrame(drawn)))
  if (from.isConnected || document.activeElement !== document.body) return
  for (const place of places) {
    const next = place?.isConnected && place.querySelector<HTMLElement>('button:not([disabled])')
    if (next) return next.focus()
  }
}
