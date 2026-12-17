import { tryPathMatches } from 'kehikot-module-protocol'

/**
 * Which of a run's views a change concerns (protocol 2.189.0, a view's `paths`), from the files the host's tracker
 * reading lists for it. Pure: nothing is fetched or run for it.
 *
 * - A view is concerned when any changed file matches any of its globs; the first such file is the reason.
 * - A view without globs concerns every change.
 * - When that leaves none, or the files are not known (not read yet, or clipped), every view opens. Never none.
 */

export interface ViewPaths {
  name: string
  paths?: readonly string[]
}

export interface Concern {
  /** The views to open, by index, in order; `because` is the changed file that matched, null when it was not asked. */
  open: { at: number; because: string | null }[]
  /** The views left closed, by index. */
  skipped: number[]
  /** Why every view opens though some name files: the files are not known, or none matched. Null otherwise. */
  all: 'unknown' | 'no-match' | null
}

export function viewsConcerned(views: readonly ViewPaths[], changedFiles: readonly string[] | null): Concern {
  const every = (all: Concern['all']): Concern => ({ open: views.map((_, at) => ({ at, because: null })), skipped: [], all })
  const named = views.some((view) => (view.paths?.length ?? 0) > 0)
  if (!named) return every(null)
  if (changedFiles === null) return every('unknown')
  const open: Concern['open'] = []
  const skipped: number[] = []
  views.forEach((view, at) => {
    const globs = view.paths ?? []
    if (globs.length === 0) return void open.push({ at, because: null })
    const file = changedFiles.find((path) => globs.some((glob) => tryPathMatches(glob, path)))
    if (file === undefined) skipped.push(at)
    else open.push({ at, because: file })
  })
  return open.length === 0 ? every('no-match') : { open, skipped, all: null }
}

/** The concern in words: why each view opens, by index, and one line on what did not open or why all did. Text only. */
export function concernSaid(views: readonly ViewPaths[], concern: Concern): { because: Record<number, string>; line: string | null } {
  const because: Record<number, string> = {}
  for (const one of concern.open) if (one.because) because[one.at] = `${one.because} changes it`
  if (concern.all === 'no-match') return { because, line: 'No view names a file this change touches, so every view opens.' }
  if (concern.all === 'unknown') return { because, line: 'The change’s files are not all read, so every view opens.' }
  if (concern.skipped.length === 0) return { because, line: null }
  const names = concern.skipped.map((at) => views[at]!.name).join(', ')
  return { because, line: `Not opened: ${names}. This change touches none of ${concern.skipped.length === 1 ? 'its' : 'their'} files.` }
}
