/** Windows process names are not unique; the executable path completes the identity. */
export function processIdentity(name: string, path?: string): string {
  const normalized = name.toLowerCase();
  const normalizedPath = (path ?? '').toLowerCase();
  return normalizedPath ? `${normalizedPath}|${normalized}` : normalized;
}

export function killActionId(name: string, path?: string): string {
  return `proc_${processIdentity(name, path)}`;
}
