import { trackerReadingResult } from 'kehikot-module-protocol'

import { changeSaid } from './state.ts'
import type { Change } from './refs.ts'

/** Whether a tracker reading says a tried change is over, and what is said of a worktree that is removed or kept. Pure. */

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

type Named = Pick<Change, 'tracker' | 'number' | 'title' | 'local'>

export const goneSaid = (change: Named, state: Ended): string => `${changeSaid(change)} was ${state}, so its worktree was removed. Try makes it again.`

export const keptSaid = (change: Named, state: Ended, why: string): string => `${changeSaid(change)} was ${state}. Its worktree is kept: ${why}.`

export const pushedSaid = (change: Named): string => `${changeSaid(change)} was tried longest ago, so its worktree was removed to make room. Try makes it again.`

/** More are kept than the limit, since none of the others may go: each with why, the first few named. */
export function overSaid(count: number, most: number, kept: readonly { name: string; why: string }[]): string {
  const named = kept.slice(0, 4).map((one) => `${one.name} (${one.why})`)
  if (kept.length > named.length) named.push(`${kept.length - named.length} more`)
  return `${count} tried worktrees are kept, more than the usual ${most}: ${named.join(', ')}.`
}

export const unrecordedSaid = (dir: string): string => `Try it has no record of making ${dir}, so it never removes it. Remove it by hand if you do not need it.`
