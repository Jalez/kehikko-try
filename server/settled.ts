import { isAbsolute, join } from 'node:path'

import { TRIED_FOLDER, keptRefOf, slugOf, type Change } from '../engine/refs.ts'
import { endedIn, goneSaid, keptSaid, type Ended } from '../engine/settled.ts'
import { QUIET, UNASKED, type Turns } from './ahead.ts'
import { folderKey, type System } from './system.ts'

/**
 * A tried change the tracker says is merged or closed: its worktree, its scratch and the ref its head was fetched into
 * go. When: the host's reading moved (the page says so), or the last thing that used the worktree ended. No timer.
 *
 * What may be removed is Try it's own, by all of these, read again at the moment of removal:
 *
 * - Its record: `kehikot-try.json` in the worktree's own folder under `.git/worktrees/`, written when Try it made the
 *   worktree and at no other time. It goes with the worktree, so one made in its place later has none.
 * - Git: a worktree registered to this repository at that very path, with no link on the way to it.
 * - Nothing of the person's in it: no branch, no lock, no file changed or added, no commit that is not the change's.
 *
 * Git removes it, never forced. Whatever is not certain is left where it is.
 */

type Tried = Pick<Change, 'tracker' | 'host' | 'repo' | 'number' | 'ref' | 'title'>

/** Try it's record of a worktree it made: where, for which change, and the commit it last put it at. */
interface Own {
  dir: string
  slug: string
  change: Tried
  sha: string
  /** What `git worktree list` says of it now. */
  listed: string[]
}

interface Waiting {
  project: string
  top: string
  own: Own
  state: Ended
}

/** What became of one worktree, for the page and the log. */
export interface Outcome {
  project: string
  /** The repository's checkout it was beside. */
  top: string
  slug: string
  change: Tried
  removed: boolean
  said: string
}

export interface SettledOptions {
  system: System
  turns: Turns
  /** Whether a run, a start, an install or a process still ending uses this worktree. */
  using(slug: string): boolean
  reading(project: string, refs: readonly string[]): Promise<unknown>
  became(outcome: Outcome): void
  /** The tracker says the change is open: what was said of it no longer holds. */
  open(project: string, change: Tried): void
  said(line: string): void
}

const RECORD = 'kehikot-try.json'

export class Settled {
  /** Merged or closed by the last reading, and not removed yet: by its folder. */
  #waiting = new Map<string, Waiting>()
  #line: Promise<void> = Promise.resolve()
  #closed = false

  constructor(private readonly options: SettledOptions) {}

  /** Try it made this worktree for a change, at this commit. A record that cannot be written keeps the worktree for good. */
  async made(dir: string, change: Change, sha: string): Promise<void> {
    if (!change.local) await this.#write(dir, change, sha, true)
  }

  /** Try it moved a worktree to this commit. One it did not make gets no record. */
  async moved(dir: string, change: Change, sha: string): Promise<void> {
    if (!change.local) await this.#write(dir, change, sha, false)
  }

  /** The host's tracker reading moved: what it says of every change Try it has a worktree of, read once. */
  reread(project: string): void {
    this.#next(async () => {
      const top = (await this.#git(project, ['rev-parse', '--show-toplevel'])).out.trim()
      const owned = isAbsolute(top) ? await this.#owned(top) : []
      if (owned.length === 0) return
      const reading = await this.options.reading(project, owned.map((own) => own.change.ref)).catch(() => null)
      for (const own of owned) {
        const state = endedIn(reading, own.change)
        if (state === 'merged' || state === 'closed') this.#waiting.set(own.dir, { project, top, own, state })
        else this.#waiting.delete(own.dir)
        if (state === 'open') this.options.open(project, own.change)
      }
      await this.#sweep()
    })
  }

  /** Something that used a worktree ended. */
  freed(): void {
    if (this.#waiting.size > 0) this.#next(() => this.#sweep())
  }

  /** The module is going: nothing more is removed. */
  close(): void {
    this.#closed = true
  }

  /** When all that was asked so far is done. */
  async settled(): Promise<void> {
    let line: Promise<void>
    do await (line = this.#line)
    while (line !== this.#line)
  }

  #next(work: () => Promise<void>): void {
    this.#line = this.#line.then(async () => {
      if (this.#closed) return
      await work().catch((error: unknown) => this.options.said(`Looking for merged changes to clean up did not work: ${error instanceof Error ? error.message : String(error)}`))
    })
  }

  async #sweep(): Promise<void> {
    const { turns } = this.options
    for (const [dir, one] of [...this.#waiting]) {
      /* Alone with its ref and in its worktree, in the order a Try and a pick take them: a Try pressed from here on waits at its fetch. */
      await turns.take(`${one.top}\u0000${keptRefOf(one.own.change)}`, () => turns.take(dir, () => this.#remove(one)))
    }
  }

  async #remove({ project, top, own, state }: Waiting): Promise<void> {
    const { system, using, became, said } = this.options
    const { dir, slug, change } = own
    /* As it is now: it may have been removed, made anew or moved to another change since the reading. */
    const still = (await this.#owned(top)).find((one) => one.dir === dir && sameChange(one.change, change))
    const kept = still ? await this.#persons(still) : null
    /* Used, or pressed while this looked: it stays waiting, for when that ends. Nothing is awaited from here to the removal. */
    if (this.#closed || using(slug)) return
    this.#waiting.delete(dir)
    if (!still) return
    if (kept) return became({ project, top, slug, change, removed: false, said: keptSaid(change, state, kept) })
    const gone = await this.#git(top, ['worktree', 'remove', dir])
    if (gone.code !== 0) {
      const why = (gone.err || gone.out).trim().split('\n').at(-1) || `exit ${gone.code}`
      return became({ project, top, slug, change, removed: false, said: keptSaid(change, state, `git did not remove it (${why})`) })
    }
    const home = join(folderKey(top), slug)
    const scratch = join(system.scratchBase, home)
    const base = system.real(system.scratchBase)
    if (system.exists(scratch)) {
      if (base && system.real(scratch) === join(base, home)) system.remove(scratch)
      else said(`The scratch folder of ${slug} is a link to another place, so it is left.`)
    }
    await this.#git(top, ['update-ref', '--no-deref', '-d', keptRefOf(change)])
    became({ project, top, slug, change, removed: true, said: goneSaid(change, state) })
  }

  /** Why a worktree is the person's to keep, or null. Anything git cannot answer keeps it. */
  async #persons(own: Own): Promise<string | null> {
    if (own.listed.some((line) => /^locked\b/.test(line))) return 'it is locked'
    if (!own.listed.includes('detached')) return 'a branch is checked out there'
    const status = await this.#git(own.dir, ['status', '--porcelain', '--ignore-submodules=none'])
    /* Files git was told to overlook (`--skip-worktree`, `--assume-unchanged`) are in no status. */
    const overlooked = await this.#git(own.dir, ['ls-files', '-v'])
    if (status.code !== 0 || overlooked.code !== 0) return 'git could not say whether files there were changed'
    if (status.out.trim() !== '' || /^(?:[a-z]|S) /m.test(overlooked.out)) return 'files there were changed or added'
    /* Every commit it was at is one Try it checked out, and it is at the change's now. */
    const within = await this.#git(own.dir, ['merge-base', '--is-ancestor', 'HEAD', own.sha])
    const moves = await this.#git(own.dir, ['reflog', '--format=%gs', 'HEAD'])
    if (within.code !== 0 || moves.code !== 0 || moves.out.split('\n').some((line) => line !== '' && !line.startsWith('checkout:'))) return 'it has commits that are not the change’s'
    return null
  }

  /** The worktrees beside a checkout that Try it made: registered there, at a path with no link in it, with its record. */
  async #owned(top: string): Promise<Own[]> {
    const { system } = this.options
    const shelf = `${top}-worktrees.noindex`
    const names = system.folders(shelf).map((one) => one.name).filter((name) => TRIED_FOLDER.test(name))
    if (names.length === 0) return []
    const listed = await this.#listed(top)
    const owned: Own[] = []
    for (const slug of names) {
      const dir = join(shelf, slug)
      const entry = listed.get(dir)
      if (!entry || system.real(dir) !== dir) continue
      const own = this.#read(await this.#home(dir, top), dir)
      if (own && own.slug === slug) owned.push({ ...own, listed: entry })
    }
    return owned
  }

  async #listed(top: string): Promise<Map<string, string[]>> {
    const ran = await this.#git(top, ['worktree', 'list', '--porcelain'])
    if (ran.code !== 0) return new Map()
    return new Map(
      ran.out
        .split('\n\n')
        .map((entry) => entry.trim().split('\n'))
        .filter((lines) => lines[0]?.startsWith('worktree '))
        .map((lines) => [lines[0]!.slice('worktree '.length), lines.slice(1)]),
    )
  }

  /** The worktree's own folder in its repository's `.git`, where its record is; null when that is not the repository of `top`. */
  async #home(dir: string, top?: string): Promise<string | null> {
    const ran = await this.#git(dir, ['rev-parse', '--path-format=absolute', '--git-dir', '--git-common-dir'])
    const [home, shared] = ran.out.trim().split('\n')
    if (ran.code !== 0 || !home || !shared || !isAbsolute(home)) return null
    if (top !== undefined && (await this.#git(top, ['rev-parse', '--path-format=absolute', '--git-common-dir'])).out.trim() !== shared) return null
    return home
  }

  #read(home: string | null, dir: string): Omit<Own, 'listed'> | null {
    if (!home) return null
    try {
      const kept = JSON.parse(this.options.system.read(join(home, RECORD)) ?? 'null') as { dir?: unknown; sha?: unknown; change?: Tried } | null
      const change = kept?.change
      if (!change || kept.dir !== dir || typeof kept.sha !== 'string' || !/^[0-9a-f]{40,64}$/.test(kept.sha)) return null
      if ((change.tracker !== 'github' && change.tracker !== 'gitlab') || !Number.isInteger(change.number)) return null
      if (![change.host, change.repo, change.ref, change.title].every((one) => typeof one === 'string')) return null
      return { dir, slug: slugOf(change), change, sha: kept.sha }
    } catch {
      return null
    }
  }

  async #write(dir: string, change: Change, sha: string, made: boolean): Promise<void> {
    const { system, said } = this.options
    try {
      const home = await this.#home(dir)
      if (!home || (!made && !this.#read(home, dir))) return
      const { tracker, host, repo, number, ref, title } = change
      system.write(join(home, RECORD), JSON.stringify({ dir, sha, change: { tracker, host, repo, number, ref, title } }))
    } catch (error) {
      said(`${slugOf(change)} is not recorded, so it stays when its change is merged: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  #git(cwd: string, args: string[]) {
    const { system } = this.options
    /* Also for git's own look before it removes: files it is told not to show are still the person's. */
    return system.run([...QUIET, '-c', 'status.showUntrackedFiles=all', ...args], { cwd, env: { ...system.env, ...UNASKED } })
  }
}

const sameChange = (one: Tried, other: Tried) => one.tracker === other.tracker && one.host === other.host && one.repo === other.repo && one.number === other.number
