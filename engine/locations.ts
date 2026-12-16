import { codeLocationSchema, type CodeLocation } from 'kehikot-module-protocol'

/**
 * Where a press in the About panel takes the person: a file of the change, or one of its hunks, as a code location
 * (`location.set`, protocol 2.13.0). The host puts it in `context.location`, and the modules that read code (Source,
 * Review) go there. Try it draws no file and no diff of its own: a hunk is only a header turned into a label.
 * Pure.
 */

export interface Hunk {
  oldStart: number
  oldLines: number
  newStart: number
  newLines: number
}

/** How many hunks of one file are kept: enough to go to, not a diff. */
export const HUNKS_PER_FILE = 40

const HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/

/** `@@ -a,b +c,d @@`, a missing count being one. */
export function hunkOf(line: string): Hunk | null {
  const match = HEADER.exec(line)
  if (!match) return null
  return { oldStart: Number(match[1]), oldLines: match[2] === undefined ? 1 : Number(match[2]), newStart: Number(match[3]), newLines: match[4] === undefined ? 1 : Number(match[4]) }
}

const range = (start: number, count: number) => (count <= 1 ? `${start}` : `${start}–${start + count - 1}`)

/** A hunk said in a few words: the new lines it covers, or the old lines it removed. */
export function hunkSaid(hunk: Hunk): string {
  if (hunk.newLines === 0) return `removed ${range(hunk.oldStart, hunk.oldLines)}`
  return `${hunk.newLines === 1 ? 'line' : 'lines'} ${range(hunk.newStart, hunk.newLines)}`
}

const parsed = (location: CodeLocation): CodeLocation | null => (codeLocationSchema.safeParse(location).success ? location : null)

/**
 * A hunk's place: its new lines at the head; a removal on the old side, with no commit, since the base commit is not
 * what Try it knows.
 */
export function hunkLocation(change: string, path: string, hunk: Hunk, head: string | undefined): CodeLocation | null {
  if (hunk.newLines === 0) {
    const line = Math.max(1, hunk.oldStart)
    return parsed({ change, path, line, ...(hunk.oldLines > 1 ? { endLine: line + hunk.oldLines - 1 } : {}), side: 'old' })
  }
  return parsed({ change, path, line: hunk.newStart, ...(hunk.newLines > 1 ? { endLine: hunk.newStart + hunk.newLines - 1 } : {}), side: 'new', ...(head ? { commit: head } : {}) })
}

/** A file's place: the first line its first hunk changed, or line 1 when no hunks are known. A deleted file: its old line 1. */
export function fileLocation(change: string, path: string, hunks: readonly Hunk[], head: string | undefined): CodeLocation | null {
  const first = hunks[0]
  if (first && hunks.every((hunk) => hunk.newLines === 0) && first.oldStart <= 1) return parsed({ change, path, line: 1, side: 'old' })
  const added = hunks.find((hunk) => hunk.newLines > 0)
  return parsed({ change, path, line: added ? Math.max(1, added.newStart) : 1, side: 'new', ...(head ? { commit: head } : {}) })
}

/**
 * The hunks of `git diff --unified=0`, per file, by its name on the side it still has (`+++ b/…`, or `--- a/…` for a
 * deleted one). Only headers are read; a file's own lines that look like one are inside a hunk and never start a file.
 */
export function hunksOf(diff: string): Record<string, Hunk[]> {
  const out: Record<string, Hunk[]> = {}
  let oldPath: string | null = null
  let path: string | null = null
  let left = 0
  for (const line of diff.split('\n')) {
    if (left > 0 && /^[-+ \\]/.test(line)) {
      if (!line.startsWith('\\')) left -= 1
      continue
    }
    left = 0
    if (line.startsWith('diff --git ')) {
      oldPath = path = null
    } else if (line.startsWith('--- ')) {
      oldPath = line === '--- /dev/null' ? null : line.replace(/^--- a\//, '')
    } else if (line.startsWith('+++ ')) {
      path = line === '+++ /dev/null' ? oldPath : line.replace(/^\+\+\+ b\//, '')
    } else if (path) {
      const hunk = hunkOf(line)
      if (!hunk) continue
      left = hunk.oldLines + hunk.newLines
      const list = (out[path] ??= [])
      if (list.length < HUNKS_PER_FILE) list.push(hunk)
    }
  }
  return out
}

export type LocateAnswer = { outcome: 'taken' | 'not-selected' | 'declined'; why: string } | null

/** The one line said after a press, by what the host answered. Plain text. */
export function locateSaid(answer: LocateAnswer, path: string, what: string | null): string {
  if (!answer) return 'Not shown: this host cannot go to a line of a change.'
  if (answer.outcome === 'taken') return `Showing ${path}${what ? `, ${what}` : ''}.`
  if (answer.outcome === 'not-selected') return 'Pick this pull or merge request on the kehikko first, then press again.'
  return `Not shown: ${answer.why.trim() || 'the kehikko declined.'}`
}
