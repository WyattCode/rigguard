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

/** Why something did not work, as one sentence. Electron puts words of its own in front of what the main process said; those are not for reading. */
export const reason = (e: unknown) => `${(e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (\w*Error: )?/, '').replace(/。+$/, '')}。`

/** 今天, 昨天, or the date; with the year once it is not this one. */
export const dayText = (at: number) => {
  const d = new Date(at)
  const then = new Date()
  const year = then.getFullYear()
  if (d.toDateString() === then.toDateString()) return '今天'
  then.setDate(then.getDate() - 1)
  if (d.toDateString() === then.toDateString()) return '昨天'
  return `${d.getFullYear() === year ? '' : `${d.getFullYear()} 年 `}${d.getMonth() + 1} 月 ${d.getDate()} 日`
}
