import type { Clean } from './CleanPage'

/**
 * What the clean page does when access to protected folders changes.
 * Its list is measured again, but never under a question that is being answered, a clean that is running,
 * or a result or error the user has not dismissed.
 */
export function onAccess(step: Clean['step'] | undefined, confirming: boolean): 'reload' | 'later' | 'leave' {
  if (confirming) return 'later'
  return step === 'ready' || step === 'loading' ? 'reload' : 'leave'
}
