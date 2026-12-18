import { join } from 'node:path'

import { TRIED_FOLDER, headRefOf, keptRefOf, keyOf, remoteFor, remotesIn, slugOf, type Change } from '../engine/refs.ts'
import { changeSaid } from '../engine/state.ts'
import type { System } from './system.ts'

/**
 * A picked change's head, here before Try is pressed: fetched, and its own warm worktree moved to it, so its hunks
 * show at once and the Try that may follow has less to do. Git only, and only this much of it:
 *
 * - Never an install, a process, a lease or a recipe, and never a git hook (`QUIET`). What is installed stays said to
 *   be the old commit's (`installed`), so a Try installs again as it would after moving the worktree itself.
 * - Only in a repository Try it already keeps a warm worktree of. It makes none and removes none: a change with no
 *   worktree of its own is only fetched, since taking another change's would cost that one its installed packages.
 * - A worktree is moved only when no run uses it or is starting in it, nothing in it changed, Try it put it where it
 *   is, and the head brings no file over one of the person's. Otherwise it is only fetched.
 * - It waits once for the pick to settle, runs one at a time, and drops what is no longer picked. No timer repeats.
 * - A failure is a line in the module's log, never the page's: Try fetches for itself, as it would have.
 */

/** How long a pick rests before anything is fetched for it. */
export const SETTLE_MS = 400

/** How long a Try may take a pre-fetch's head for its own fetch. After it, Try asks the repository again. */
const FRESH_MS = 60_000

/**
 * Git as a pick may run it: no hooks (a folder that holds none), no file-system monitor started, no clean-up after a
 * fetch. Try's own checkout runs its hooks at the press, as before.
 */
export const QUIET = ['git', '-c', 'core.hooksPath=/dev/null', '-c', 'core.fsmonitor=false', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false'] as const

/** And nothing it runs may ask the person for a password: they only picked something. */
export const UNASKED = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: 'true', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' }

/** One at a time for each name: a worktree's folder, or a ref being fetched. */
export class Turns {
  #last = new Map<string, Promise<unknown>>()

  async take<T>(name: string, work: () => Promise<T>): Promise<T> {
    const before = this.#last.get(name)
    const mine = (async () => {
      await before?.catch(() => undefined)
      return work()
    })()
    this.#last.set(name, mine)
    try {
      return await mine
    } finally {
      if (this.#last.get(name) === mine) this.#last.delete(name)
    }
  }
}

interface Wish {
  key: string
  project: string
  change: Change & { headSha: string }
}

interface Job {
  wish: Wish
  /** The ref it fetches into, once its repository is known. */
  ref: string | null
  stop: AbortController
  /** A Try waits for it: it is no longer the pick's to drop. */
  joined: boolean
}

export interface AheadOptions {
  system: System
  turns: Turns
  /** Whether a run uses this worktree, or is starting in it. */
  using(slug: string): boolean
  /** Why a worktree may not be moved to this commit: it would write over a file of the person's. Null: it may. */
  blocked(dir: string, sha: string): Promise<string | null>
  /** A change's worktree was moved to this commit; said while nothing else is done in it. */
  moved(dir: string, change: Change, sha: string): Promise<void>
  /** The head of a kehikko's pick arrived. */
  arrived(key: string): void
  /** A line for the module's log. */
  said(line: string): void
}

export class Ahead {
  #wanted = new Map<string, Wish>()
  #job: Job | null = null
  #line: Promise<void> = Promise.resolve()
  #waiting = new Set<Promise<void>>()
  #fetched = new Map<string, string>()
  #fresh = new Map<string, { sha: string; at: number; change: Wish['change'] }>()

  constructor(private readonly options: AheadOptions) {}

  /** The last head fetched for a kehikko's pick: `gh-7 <commit>`. */
  fetched(key: string): string | null {
    return this.#fetched.get(key) ?? null
  }

  /** What a kehikko has picked now; null for nothing. Only a change whose head the tracker said is fetched. */
  pick(key: string, project: string, change: Change | null): void {
    const before = this.#wanted.get(key)
    if (before && change && before.project === project && keyOf(before.change) === keyOf(change) && before.change.headSha === change.headSha && before.change.lastPushAt === change.lastPushAt) return
    this.#wanted.delete(key)
    if (this.#job?.wish.key === key && !this.#job.joined) this.#job.stop.abort()
    if (!change?.headSha || change.local) return
    const wish: Wish = { key, project, change: { ...change, headSha: change.headSha } }
    this.#wanted.set(key, wish)
    /* By its turn it may be the pick no more: `#run` looks. */
    const settled = this.options.system.pause(SETTLE_MS).then(() => (this.#line = this.#line.then(() => this.#run(wish))))
    this.#waiting.add(settled)
    void settled.finally(() => this.#waiting.delete(settled))
  }

  /** Nothing is picked anywhere: the module is going. */
  drop(): void {
    this.#wanted.clear()
    this.#job?.stop.abort()
  }

  /** When every pick so far is done with. */
  async settled(): Promise<void> {
    while (this.#waiting.size > 0) await Promise.all(this.#waiting)
  }

  /**
   * A Try's fetch of a change. It waits for a pre-fetch of the same change instead of racing it, and takes a head
   * fetched in the last minute instead of fetching again: once, and not when the Try knows of a later push.
   */
  async join(top: string, change: Change, fetch: () => Promise<string>): Promise<string> {
    const ref = `${top}\u0000${keptRefOf(change)}`
    if (this.#job?.ref === ref) this.#job.joined = true
    return this.options.turns.take(ref, async () => {
      const fresh = this.#fresh.get(ref)
      this.#fresh.delete(ref)
      const same = fresh && fresh.change.lastPushAt === change.lastPushAt && (!change.headSha || change.headSha === fresh.sha || change.headSha === fresh.change.headSha)
      return same && this.options.system.now() - fresh.at < FRESH_MS ? fresh.sha : fetch()
    })
  }

  async #run(wish: Wish): Promise<void> {
    if (this.#wanted.get(wish.key) !== wish) return
    const job: Job = { wish, ref: null, stop: new AbortController(), joined: false }
    this.#job = job
    try {
      await this.#fetch(job)
    } catch (error) {
      if (!job.stop.signal.aborted) this.options.said(`Fetching ${changeSaid(wish.change)} ahead of a Try did not work: ${error instanceof Error ? error.message : String(error)}`)
    } finally {
      this.#job = null
    }
  }

  async #git(cwd: string, args: string[], signal?: AbortSignal): Promise<string> {
    const { system } = this.options
    const ran = await system.run([...QUIET, ...args], { cwd, env: { ...system.env, ...UNASKED }, ...(signal ? { signal } : {}) })
    if (ran.code !== 0) throw new Error((ran.err || ran.out).trim().split('\n').at(-1) || `git ${args[0]} failed`)
    return ran.out.trim()
  }

  async #fetch(job: Job): Promise<void> {
    const { system, turns } = this.options
    const { key, project, change } = job.wish
    const top = await this.#git(project, ['rev-parse', '--show-toplevel'])
    const shelf = `${top}-worktrees.noindex`
    /* Only where something was tried before. */
    if (!system.folders(shelf).some((one) => TRIED_FOLDER.test(one.name) && system.exists(join(shelf, one.name, '.git')))) return
    const remote = remoteFor(remotesIn(await this.#git(top, ['remote', '-v'])), change.host, change.repo)
    if (!remote) return

    const kept = keptRefOf(change)
    const ref = `${top}\u0000${kept}`
    job.ref = ref
    const got = await turns.take(ref, async () => {
      const here = await this.#git(top, ['for-each-ref', '--format=%(objectname)', kept])
      if (here === change.headSha) return { sha: here, fetched: false }
      if (job.stop.signal.aborted) throw new Error('dropped')
      await this.#git(top, ['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', '--no-recurse-submodules', remote, `+${headRefOf(change)}:${kept}`], job.stop.signal)
      const sha = await this.#git(top, ['rev-parse', kept])
      this.#fresh.set(ref, { sha, at: system.now(), change })
      return { sha, fetched: true }
    })
    const moved = this.#wanted.get(key) === job.wish && (await this.#move(top, join(shelf, slugOf(change)), change, got.sha))
    if (!got.fetched && !moved) return
    this.#fetched.set(key, `${slugOf(change).replace(/^try-/, '')} ${got.sha}`)
    this.options.arrived(key)
  }

  /** Move the change's own worktree to its head, when it is Try it's to move. */
  async #move(top: string, dir: string, change: Change, sha: string): Promise<boolean> {
    const { system, turns, using } = this.options
    return turns.take(dir, async () => {
      if (using(slugOf(change)) || !system.exists(join(dir, '.git'))) return false
      const status = (await this.#git(dir, ['status', '--porcelain=v2', '--branch'])).split('\n')
      /* At the head already, on a branch, or with files changed or added. */
      if (status.includes(`# branch.oid ${sha}`) || !status.includes('# branch.head (detached)') || status.some((line) => !line.startsWith('#'))) return false
      /* Of another repository, or at a commit somebody made there: only a checkout leaves it where Try it put it. */
      const shared = ['rev-parse', '--path-format=absolute', '--git-common-dir']
      if ((await this.#git(dir, shared)) !== (await this.#git(top, shared))) return false
      const last = await this.#git(dir, ['reflog', '-1', '--format=%gs', 'HEAD'])
      if (last !== '' && !last.startsWith('checkout:')) return false
      if (await this.options.blocked(dir, sha)) return false
      await this.#git(dir, ['checkout', '--quiet', '--detach', sha])
      await this.options.moved(dir, change, sha)
      return true
    })
  }
}
