export const CONFIRMATION_CANCELLED = 'IGUARD_CONFIRMATION_CANCELLED';

/** IPC errors cross the context bridge as plain objects in some Electron versions. */
export function isConfirmationCancelled(error: unknown): boolean {
  const message =
    typeof error === 'object' && error !== null && 'message' in error
      ? String((error as { message: unknown }).message)
      : typeof error === 'string'
        ? error
        : '';
  return message.includes(CONFIRMATION_CANCELLED);
}
