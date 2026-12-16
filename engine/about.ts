import type { TrackerFile, TrackerRow } from 'kehikot-module-protocol'

import { changeSaid } from './state.ts'

/**
 * What a picked change is about, from the host's tracker reading alone (`tracker.get` with `detail: 'detail'`): its
 * title, its description and the files it touches, grouped by area. Pure. Nothing here runs a process, fetches or
 * reads a worktree; a commit list is not in the protocol's reading, so it is not shown.
 */

/** Folders whose children are each a package of a workspace: `packages/ui/…` is the area `packages/ui`. */
export const WORKSPACE_FOLDERS: readonly string[] = ['packages', 'apps', 'libs', 'services', 'modules', 'crates', 'plugins', 'extensions']

export const TOP_LEVEL = 'top level'

/** The area a path is in: its top-level folder, a workspace package, or the top level. */
export function areaOf(path: string): string {
  const parts = path.replace(/^\.\//, '').split('/').filter(Boolean)
  if (parts.length < 2) return TOP_LEVEL
  if (parts.length >= 3 && WORKSPACE_FOLDERS.includes(parts[0]!)) return `${parts[0]}/${parts[1]}`
  return parts[0]!
}

export interface Area {
  name: string
  files: number
  additions: number
  deletions: number
  /** Every file in it had its lines counted; when not, the line counts are at least these. */
  counted: boolean
}

export interface Diffstat {
  areas: Area[]
  files: number
  additions: number
  deletions: number
  counted: boolean
}

/** The files grouped by area, the most changed lines first, then by name. */
export function diffstatOf(files: readonly TrackerFile[]): Diffstat {
  const byName = new Map<string, Area>()
  for (const file of files) {
    const name = areaOf(file.path)
    const area = byName.get(name) ?? { name, files: 0, additions: 0, deletions: 0, counted: true }
    area.files += 1
    area.additions += file.additions ?? 0
    area.deletions += file.deletions ?? 0
    if (file.additions === undefined || file.deletions === undefined) area.counted = false
    byName.set(name, area)
  }
  const areas = [...byName.values()].sort((a, b) => b.additions + b.deletions - (a.additions + a.deletions) || a.name.localeCompare(b.name))
  return {
    areas,
    files: files.length,
    additions: areas.reduce((sum, area) => sum + area.additions, 0),
    deletions: areas.reduce((sum, area) => sum + area.deletions, 0),
    counted: areas.every((area) => area.counted),
  }
}

/** A description's first `lines` lines, its breaks kept and blank edges trimmed, and how many more there are. */
export function foldBody(body: string, lines = 6): { shown: string; more: number } {
  const all = body.replace(/\r\n?/g, '\n').split('\n')
  while (all.length > 0 && all[0]!.trim() === '') all.shift()
  while (all.length > 0 && all.at(-1)!.trim() === '') all.pop()
  return { shown: all.slice(0, lines).join('\n'), more: Math.max(0, all.length - lines) }
}

export interface About {
  /** The change's ref, as the selection spells it: where a press points (`location.change`). */
  ref: string
  /** What finds its worktree: the tracker, host, repository and number. */
  change: { tracker: 'github' | 'gitlab'; host: string; repo: string; number: number }
  /** The head commit the detail was read at, when it carried one. */
  head?: string
  /** The branch it would merge into, when the tracker said. */
  base?: string
  /** Each area's files, in the tracker's order: each one a press to its place. */
  filesIn: Record<string, string[]>
  title: string
  /** Whether the reading holds this change's detail yet; until it does, there is no body or files to show. */
  read: boolean
  body: string
  bodyClipped: boolean
  filesClipped: boolean
  stat: Diffstat
}

export function aboutOf(row: TrackerRow | null | undefined): About | null {
  if (!row || row.kind !== 'change') return null
  const detail = row.detail
  const head = (detail as { headSha?: string | null } | undefined)?.headSha ?? undefined
  const filesIn: Record<string, string[]> = {}
  for (const file of detail?.files ?? []) (filesIn[areaOf(file.path)] ??= []).push(file.path)
  return {
    ref: row.ref,
    change: { tracker: row.tracker, host: row.host, repo: row.repo, number: row.number },
    ...(head ? { head } : {}),
    ...(row.baseBranch ? { base: row.baseBranch } : {}),
    filesIn,
    title: changeSaid(row),
    read: Boolean(detail),
    body: detail?.body ?? '',
    bodyClipped: detail?.bodyClipped ?? false,
    filesClipped: detail?.filesClipped ?? false,
    stat: diffstatOf(detail?.files ?? []),
  }
}
