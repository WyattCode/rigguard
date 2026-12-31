import NumberFlow from '@number-flow/react'
import { useEffect, useState } from 'react'
import { size } from './format'

/**
 * A size whose digits roll when it changes. It reads the same as sizeText, and stays still when macOS is set to reduce motion.
 * `rise`: the size to start from, so a figure that is new on screen still shows where it came from.
 * `split`: the unit in an element of its own, for places that set it in smaller type. It changes together with the number.
 */
export function Size({ bytes, rise, split }: { bytes: number; rise?: number; split?: boolean }) {
  // With motion reduced there is nothing to roll, so do not show the starting figure at all.
  const [shown, setShown] = useState(() => (rise === undefined || matchMedia('(prefers-reduced-motion: reduce)').matches ? bytes : rise))
  // NumberFlow only rolls from a number it has already drawn, so the new one waits a moment.
  useEffect(() => {
    if (shown === bytes) return
    const timer = setTimeout(() => setShown(bytes), rise === undefined ? 0 : 250)
    return () => clearTimeout(timer)
  }, [bytes, rise, shown])
  const { value, unit } = size(shown)
  const below = value.startsWith('<')
  const digits = value.split('.')[1]?.length ?? 0
  return (
    <>
      <NumberFlow
        value={Number(below ? value.slice(1) : value)}
        format={{ minimumFractionDigits: digits, maximumFractionDigits: digits, useGrouping: false }}
        prefix={below ? '<' : undefined}
        suffix={split ? undefined : ` ${unit}`}
      />
      {split && <u>{unit}</u>}
    </>
  )
}

/** A number of things, whose digits roll in the same way. */
export const Count = ({ count, unit }: { count: number; unit: string }) => (
  <>
    <NumberFlow value={count} />
    <u>{unit}</u>
  </>
)
