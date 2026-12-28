/** From macOS 27.3 the Full Disk Access list no longer takes a dropped app; it has to be added with "+". */
export function addsWithPlus(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map(Number)
  return major > 27 || (major === 27 && minor >= 3)
}
