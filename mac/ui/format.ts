/** macOS counts a gigabyte as 1,000,000,000 bytes. */
export function size(bytes: number): { value: string; unit: string } {
  const gb = bytes / 1e9
  if (gb >= 100) return { value: gb.toFixed(0), unit: 'GB' }
  if (gb >= 1) return { value: gb.toFixed(1), unit: 'GB' }
  if (bytes >= 1e6) return { value: (bytes / 1e6).toFixed(0), unit: 'MB' }
  return { value: bytes > 0 ? '<1' : '0', unit: 'MB' }
}

export const sizeText = (bytes: number) => {
  const s = size(bytes)
  return `${s.value} ${s.unit}`
}
