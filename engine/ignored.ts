/**
 * Whose a file in a tried worktree is when git says nothing of it: Try it's, when its own steps wrote it, or the
 * person's. Judged from listings at three moments (a press, when the try is up or failed, when its last process ended)
 * and what went on between them. What cannot be explained is the person's. Pure.
 */

/** What went on since the last listing: nothing, a press until it is up (installs, starts), or a try that is up. */
export type Since = 'idle' | 'starting' | 'running'

export interface Listing {
  /** Each file by its path in the worktree, with what tells it apart from another in its place. */
  files: Map<string, string>
  /** Build folders that are Try it's as a whole: not looked into. */
  whole: Set<string>
}

/** What is kept of a worktree between listings. */
export interface Known {
  files: Record<string, string>
  /** Those of `files` that are the person's: until they are gone. */
  theirs: string[]
  /** Build folders made by an install or a start. */
  whole: string[]
}

/** The most files looked at: beyond them nothing is told apart. */
export const LOOKED_MOST = 2000

/** Packages and caches, by name, at any depth: never anybody's work, and never looked into. */
const GENERATED = new Set([
  'node_modules', '.venv', 'venv', '__pycache__', '.next', '.nuxt', '.svelte-kit', '.astro', '.turbo', '.vite', '.parcel-cache', '.cache', '.gradle', '.pytest_cache', '.mypy_cache', '.ruff_cache', '.DS_Store',
])
const BUILT = new Set(['dist', 'build', 'out', 'target'])
/** What an app in use writes by itself: logs, databases, process and lock files. */
const RUNTIME = /\.log(\.\d+)?$|\.(sqlite3?|db)(-wal|-shm|-journal)?$|\.(pid|sock|lock)$/
/** Settings a person types: compared by what they say, not by size and time. */
const TYPED = /(^|\/)\.env[^/]*$|\.local$/

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export const generated = (path: string): boolean => path.split('/').some((part) => GENERATED.has(part)) || path.endsWith('.tsbuildinfo')
export const typed = (path: string): boolean => TYPED.test(path)

/** Whether a build folder is Try it's as a whole: an install or a start made it, where there was none at the press. */
export function wholeNow(folder: string, known: Known | null, since: Since): boolean {
  if (!known || !BUILT.has(nameOf(folder))) return false
  return known.whole.includes(folder) || (since === 'starting' && !Object.keys(known.files).some((path) => path.startsWith(`${folder}/`)))
}

/** What is known after one more listing. With nothing known before, every file there is the person's. */
export function knownAfter(known: Known | null, now: Listing, since: Since): Known {
  const before = known ?? { files: {}, theirs: [], whole: [] }
  const during = known ? since : 'idle'
  const theirs = before.theirs.filter((path) => now.files.has(path))
  for (const [path, is] of now.files) {
    if (before.files[path] === is || theirs.includes(path)) continue
    if (during === 'idle' || (during === 'running' && !RUNTIME.test(path))) theirs.push(path)
  }
  return { files: Object.fromEntries(now.files), theirs: theirs.sort(), whole: [...now.whole] }
}

/** What was kept, read back; null when it is not what is kept. */
export function knownFrom(text: string | null): Known | null {
  try {
    const { files, theirs, whole } = JSON.parse(text ?? 'null') as Known
    const words = (some: unknown) => Array.isArray(some) && some.every((one) => typeof one === 'string')
    return files !== null && typeof files === 'object' && !Array.isArray(files) && words(theirs) && words(whole) ? { files, theirs, whole } : null
  } catch {
    return null
  }
}

/** A disk may hold `.env` and `.ENV` as one file. */
const folded = (path: string) => path.normalize('NFC').toLowerCase()

/** The first file of the person's that a new commit would write over: the same path, or one inside the other. */
export function inTheWay(theirs: readonly string[], brought: readonly string[]): { brought: string; theirs: string } | null {
  for (const one of brought) {
    const is = folded(one)
    const found = theirs.find((path) => {
      const mine = folded(path)
      return mine === is || mine.startsWith(`${is}/`) || is.startsWith(`${mine}/`)
    })
    if (found !== undefined) return { brought: one, theirs: found }
  }
  return null
}

const byHand = (dir: string) => `; it is at ${dir}, to remove by hand if you do not need them`

export function theirsSaid(theirs: readonly string[], dir: string): string {
  const more = theirs.length > 3 ? ` and ${theirs.length - 3} more` : ''
  return `git ignores files there that may be yours (${theirs.slice(0, 3).join(', ')}${more})${byHand(dir)}`
}

export const unknownSaid = (why: 'many' | 'unread', dir: string): string =>
  `${why === 'many' ? `git ignores more than ${LOOKED_MOST} files there, too many to tell whose they are` : 'files git ignores there could not be read'}${byHand(dir)}`

export const blockedSaid = (way: { brought: string; theirs: string }, dir: string): string =>
  `The new commit brings ${way.brought}, and ${way.theirs} in ${dir} may be yours, so nothing was changed. Move or delete it, then press Try again.`
