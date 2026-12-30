/**
 * What iSweep remembers about Full Disk Access between runs. The package is signed ad hoc, so macOS ties
 * the permission to one exact build: after an update the old entry still shows as on and no longer works.
 */
export interface Grant {
  /** Protected folders could be read at some point. */
  had: boolean
  /** The version that last read them, or the one that first wrote this record. */
  version: string
  /** iSweep had been used on this Mac before this record existed. */
  returning: boolean
}

/** never: no permission was ever given. lost: an update took it away. maybe: an earlier version may have had it. */
export type Past = 'never' | 'lost' | 'maybe'

export function parse(text: string | null): Grant | null {
  if (!text) return null
  try {
    const kept = JSON.parse(text) as Partial<Grant> | null
    if (!kept || typeof kept.had !== 'boolean' || typeof kept.version !== 'string') return null
    return { had: kept.had, version: kept.version, returning: kept.returning === true }
  } catch {
    return null
  }
}

/** Why the permission is missing now, as far as it can be told. Only asked while it is missing. */
export function past(grant: Grant | null, version: string): Past {
  if (!grant) return 'never'
  // Gone within one version: it was switched off by hand, which is no different from never giving it.
  if (grant.had) return grant.version === version ? 'never' : 'lost'
  return grant.returning ? 'maybe' : 'never'
}

/** applications: where it belongs. image: a place that cannot be written, a disk image or a quarantine copy. */
export type Spot = 'applications' | 'image' | 'elsewhere'

export function spot(inApplications: boolean, writable: boolean): Spot {
  if (inApplications) return 'applications'
  return writable ? 'elsewhere' : 'image'
}
