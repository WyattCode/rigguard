import type { Clean } from './CleanPage'

/**
 * Every 授权… in the app, whichever window it is in: opens the card, which opens System Settings at the page it needs.
 * After an update the entry of the earlier build is removed first: it shows as on and is of no use,
 * and the list will not take iSweep a second time while it is there. If that fails the card says how
 * to remove it by hand.
 */
export async function authorize(): Promise<void> {
  const past = await window.isweep.accessPast().catch(() => 'never')
  if (past !== 'never') await window.isweep.resetAccess().catch(() => false)
  await window.isweep.openAccessGuide()
}

/**
 * What the clean page does when access to protected folders changes.
 * Its list is measured again, but never under a question that is being answered, a clean that is running,
 * or an error about the list itself.
 */
export function onAccess(step: Clean['step'] | undefined, confirming: boolean): 'reload' | 'later' | 'leave' {
  if (confirming) return 'later'
  return step === 'ready' || step === 'loading' ? 'reload' : 'leave'
}
