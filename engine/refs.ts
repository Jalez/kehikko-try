import type { TrackerRow } from 'kehikot-module-protocol'

/**
 * Which change to try, from what the kehikko points at: the refs the person picked (`context.selection`), read
 * through the host's tracker reading (`tracker.get`). Pure. No tracker module is named: a pick from any module
 * that sets the selection is the same pick.
 */

/** A change, as much of a tracker row as trying it needs. */
export interface Change {
  ref: string
  tracker: 'github' | 'gitlab'
  host: string
  repo: string
  number: number
  title: string
  url: string
  state: 'open' | 'closed' | 'merged'
  headBranch?: string
  /** When its head was last pushed, as the tracker said: the mark "New commits" is read against. */
  lastPushAt?: string
  /** The head commit, where the reading carried detail. */
  headSha?: string
  /** The repository the head lives in, when it is a fork's. */
  fork?: string
  /**
   * Not a change but the space's own branch (protocol 2.166.0, `context.space.branch`), in the project's own
   * repository: tried from the branch as it is there, with nothing fetched.
   */
  local?: { branch: string; space: string }
}

/** A branch's name as a target and a folder name may carry it. */
export const BRANCH = /^[A-Za-z0-9._/-]{1,255}$/

/** The space's own branch as something to try (2.166.0). `space` is its name, for a person. */
export function branchTarget(branch: string, space: string): Change {
  return {
    ref: `branch:${branch}`,
    tracker: 'github',
    host: '',
    repo: '',
    number: 0,
    title: space ? `${space}: branch ${branch}` : `Branch ${branch}`,
    url: '',
    state: 'open',
    local: { branch, space },
  }
}

export function changeOf(row: TrackerRow): Change | null {
  if (row.kind !== 'change') return null
  const detail = row.detail as { headSha?: string | null } | undefined
  const fork = (row as { fork?: { repo?: string } }).fork?.repo
  return {
    ref: row.ref,
    tracker: row.tracker,
    host: row.host,
    repo: row.repo,
    number: row.number,
    title: row.title,
    url: row.url,
    state: row.state,
    ...(row.headBranch ? { headBranch: row.headBranch } : {}),
    ...(row.lastPushAt ? { lastPushAt: row.lastPushAt } : {}),
    ...(detail?.headSha ? { headSha: detail.headSha } : {}),
    ...(fork ? { fork } : {}),
  }
}

/** What there is to try: one change, or the changes to pick from and why there is no one. */
export type Choice =
  | { kind: 'one'; change: Change }
  | { kind: 'several'; offer: Change[] }
  | { kind: 'none'; offer: Change[]; issues: number }

/**
 * One change picked → that one. Several → say so and offer them. None picked (or only issues) → offer the open
 * changes the space holds, never guess one.
 */
export function pickOf(selection: readonly string[], picked: readonly TrackerRow[], held: readonly TrackerRow[] = []): Choice {
  const bySelection = selection
    .map((ref) => picked.find((row) => row.ref === ref))
    .filter((row): row is TrackerRow => row !== undefined)
  const changes = unique(bySelection.map(changeOf).filter((one): one is Change => one !== null))
  if (changes.length === 1) return { kind: 'one', change: changes[0]! }
  if (changes.length > 1) return { kind: 'several', offer: changes }
  const offer = unique(held.map(changeOf).filter((one): one is Change => one !== null && one.state === 'open'))
  return { kind: 'none', offer, issues: bySelection.length }
}

function unique(changes: Change[]): Change[] {
  const seen = new Set<string>()
  return changes.filter((one) => {
    const key = keyOf(one)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** One change whatever ref spelled it: `github.com/owner/repo#12`. */
export function keyOf(change: Pick<Change, 'host' | 'repo' | 'number' | 'local'>): string {
  if (change.local) return `branch:${change.local.branch}`
  return `${change.host}/${change.repo}#${change.number}`
}

/** The worktree's folder name for a change: `try-gh-12`, `try-gl-340`. Only letters, digits and dashes. */
export function slugOf(change: Pick<Change, 'tracker' | 'number' | 'local'>): string {
  if (change.local) return `try-br-${change.local.branch.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'branch'}`
  return `try-${change.tracker === 'github' ? 'gh' : 'gl'}-${change.number}`
}

/** A worktree folder name Try it made: a change's or a branch's. */
export const TRIED_FOLDER = /^try-(?:(?:gh|gl)-\d+|br-[a-z0-9-]{1,60})$/

/** The ref a tracker keeps a change's head under, which a fetch from the repository reads (forks included). */
export function headRefOf(change: Pick<Change, 'tracker' | 'number'>): string {
  return change.tracker === 'github' ? `refs/pull/${change.number}/head` : `refs/merge-requests/${change.number}/head`
}

/** Where the fetched head is kept in the local repository: out of the way of every branch. */
export function keptRefOf(change: Pick<Change, 'tracker' | 'number'>): string {
  return `refs/kehikot-try/${change.tracker === 'github' ? 'gh' : 'gl'}-${change.number}`
}

/**
 * Whether a remote's address is this repository on this host: `git@github.com:owner/repo.git`,
 * `https://github.com/owner/repo`, `ssh://git@gitlab.example.org:2222/group/sub/repo.git`. Case-blind on the
 * host and the path, as both trackers are.
 */
export function remoteIs(url: string, host: string, repo: string): boolean {
  const spelled = url.trim()
  const scp = /^[\w.-]+@([^:/]+):(.+)$/.exec(spelled)
  let at: string | null = null
  let path: string | null = null
  if (scp) {
    at = scp[1]!
    path = scp[2]!
  } else {
    try {
      const parsed = new URL(spelled)
      at = parsed.hostname
      path = parsed.pathname
    } catch {
      return false
    }
  }
  const clean = path.replace(/^\/+/, '').replace(/\.git$/, '').replace(/\/+$/, '')
  return at.toLowerCase() === host.toLowerCase() && clean.toLowerCase() === repo.toLowerCase()
}

/** The remotes `git remote -v` lists: name → fetch address. */
export function remotesIn(listed: string): Record<string, string> {
  const remotes: Record<string, string> = {}
  for (const line of listed.split('\n')) {
    const match = /^(\S+)\s+(\S+)\s+\(fetch\)$/.exec(line.trim())
    if (match) remotes[match[1]!] = match[2]!
  }
  return remotes
}

/**
 * A remote of a repository that names this one, by its remotes as `git remote -v` lists them (name → fetch
 * address). `origin` first when several do.
 */
export function remoteFor(remotes: Readonly<Record<string, string>>, host: string, repo: string): string | null {
  const names = Object.keys(remotes).filter((name) => remoteIs(remotes[name]!, host, repo))
  if (names.includes('origin')) return 'origin'
  return names[0] ?? null
}

/** The same, with a repository named `owner/repo` and no host (a recipe's `within`): any host. */
export function remoteForRepo(remotes: Readonly<Record<string, string>>, repo: string): string | null {
  const names = Object.keys(remotes).filter((name) => {
    const url = remotes[name]!
    const host = /^[\w.-]+@([^:/]+):/.exec(url)?.[1] ?? safeHost(url)
    return host !== null && remoteIs(url, host, repo)
  })
  if (names.includes('origin')) return 'origin'
  return names[0] ?? null
}

function safeHost(url: string): string | null {
  try {
    return new URL(url).hostname
  } catch {
    return null
  }
}

/** Whether a change has moved since it was tried: its head commit when both are known, else its push time. */
export function moved(tried: Pick<Change, 'headSha' | 'lastPushAt'> & { sha: string }, now: Pick<Change, 'headSha' | 'lastPushAt'>): boolean {
  if (now.headSha) return now.headSha !== tried.sha
  if (now.lastPushAt && tried.lastPushAt) return now.lastPushAt !== tried.lastPushAt
  return false
}
