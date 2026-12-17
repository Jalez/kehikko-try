import { trackerReadingResult } from 'kehikot-module-protocol'

import { changeSaid } from './state.ts'
import type { Change } from './refs.ts'

/** Whether a tracker reading says a tried change is over, and what is said of its worktree then. Pure. */

export type Ended = 'merged' | 'closed'

/**
 * What a reading (`tracker.get`) says of one change. Null for anything that is not a definite answer about this very
 * change: no reading, no row, another repository's row, or a source that could not be read this time.
 */
export function endedIn(reading: unknown, change: Pick<Change, 'tracker' | 'host' | 'repo' | 'number'>): Change['state'] | null {
  const read = trackerReadingResult.safeParse(reading)
  if (!read.success) return null
  const same = (one: { tracker: string; host: string; repo: string }) =>
    one.tracker === change.tracker && one.host.toLowerCase() === change.host.toLowerCase() && one.repo.toLowerCase() === change.repo.toLowerCase()
  if (read.data.sources.some((source) => same(source) && source.error !== null)) return null
  return read.data.rows.find((row) => row.kind === 'change' && row.number === change.number && same(row))?.state ?? null
}

type Named = Pick<Change, 'tracker' | 'number' | 'title'>

export const goneSaid = (change: Named, state: Ended): string => `${changeSaid(change)} was ${state}, so its worktree was removed. Try makes it again.`

export const keptSaid = (change: Named, state: Ended, why: string): string => `${changeSaid(change)} was ${state}. Its worktree is kept: ${why}.`
