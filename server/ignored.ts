import { basename, join } from 'node:path'

import { LOOKED_MOST, blockedSaid, generated, inTheWay, knownAfter, knownFrom, theirsSaid, typed, unknownSaid, wholeNow, type Known, type Listing, type Since } from '../engine/ignored.ts'
import { folderKey, type Ran, type System } from './system.ts'

/**
 * The files in a tried worktree that git does not keep, and which of them are the person's (`engine/ignored.ts` says by
 * what rule). Listed at a press, when the try is up or failed, at Stop, when its last process ended, and before anything
 * is removed or overwritten: no watcher, no timer, and packages are never looked into. What is known between two
 * listings is in the worktree's own git folder, beside Try it's record of it, and goes with it.
 */

const RECORD = 'kehikot-try-files.json'

export interface IgnoredOptions {
  system: System
  git(cwd: string, args: string[]): Promise<Ran>
  /** The worktree's own folder in its repository's `.git`. */
  home(dir: string): Promise<string | null>
  said(line: string): void
}

export class Ignored {
  /** What goes on in each worktree since it was last listed; none: nothing does. */
  #since = new Map<string, Since>()

  constructor(private readonly options: IgnoredOptions) {}

  /** Try it made this worktree, just now: what is there came with it. */
  async made(dir: string): Promise<void> {
    await this.#list(dir, { files: {}, theirs: [], whole: [] }, 'starting', 'starting')
  }

  /** A press is about to change this worktree: what changed there since, unexplained, is the person's. */
  async pressed(dir: string): Promise<void> {
    await this.#list(dir, await this.#known(dir), this.#now(dir), 'starting')
  }

  /** Its try is up, failed or was stopped: what is there now and was not at the press, its steps wrote. */
  async up(dir: string): Promise<void> {
    if (this.#since.has(dir)) await this.#list(dir, await this.#known(dir), this.#now(dir), 'running')
  }

  /** The last process that used it ended. */
  async ended(dir: string): Promise<void> {
    if (this.#since.has(dir)) await this.#list(dir, await this.#known(dir), this.#now(dir), 'idle')
  }

  /** The worktrees of this name that something has used since they were last listed. */
  used(slug: string): string[] {
    return [...this.#since.keys()].filter((dir) => basename(dir) === slug)
  }

  /** Why the files there keep a worktree, or null. */
  async keeps(dir: string): Promise<string | null> {
    const theirs = await this.#theirs(dir)
    if (typeof theirs === 'string') return unknownSaid(theirs, dir)
    return theirs.length > 0 ? theirsSaid(theirs, dir) : null
  }

  /** Why moving a worktree to a commit would write over the person's, or null: git does so without a word. */
  async blocks(dir: string, sha: string): Promise<string | null> {
    const ran = await this.options.git(dir, ['diff', '--name-only', '--no-renames', '--diff-filter=A', '-z', 'HEAD', sha])
    if (ran.code !== 0) return `Git could not say what the new commit brings, so nothing was changed: ${ran.err.trim().split('\n').at(-1)}`
    const brought = ran.out.split('\0').filter(Boolean)
    if (brought.length === 0) return null
    const theirs = await this.#theirs(dir)
    const way = inTheWay(typeof theirs === 'string' ? brought.flatMap((path) => this.#there(dir, path)) : theirs, brought)
    return way ? blockedSaid(way, dir) : null
  }

  #now(dir: string): Since {
    return this.#since.get(dir) ?? 'idle'
  }

  /** What is there at a path, or at the first file on the way to it. */
  #there(dir: string, path: string): string[] {
    const parts = path.split('/')
    for (let deep = 1; deep <= parts.length; deep++) {
      const upto = parts.slice(0, deep).join('/')
      const is = this.options.system.look(join(dir, upto))
      if (!is) return []
      if (is.kind !== 'folder' || deep === parts.length) return [upto]
    }
    return []
  }

  async #theirs(dir: string): Promise<string[] | 'many' | 'unread'> {
    const known = await this.#known(dir)
    const now = await this.#listing(dir, known, this.#now(dir))
    return typeof now === 'string' ? now : knownAfter(known, now, this.#now(dir)).theirs
  }

  async #known(dir: string): Promise<Known | null> {
    const home = await this.options.home(dir)
    return home ? knownFrom(this.options.system.read(join(home, RECORD))) : null
  }

  async #list(dir: string, known: Known | null, since: Since, next: Since): Promise<void> {
    const { system, home, said } = this.options
    /* Until this listing is kept, what comes after it cannot be told from what came before: nobody's but the person's. */
    if (next === 'idle') this.#since.delete(dir)
    else this.#since.set(dir, 'idle')
    try {
      const at = await home(dir)
      if (!at) return
      const now = await this.#listing(dir, known, since)
      /* Too many, or not read: nothing is known, until a later press says all there is the person's. */
      system.write(join(at, RECORD), typeof now === 'string' ? 'null' : JSON.stringify(knownAfter(known, now, since)))
      if (next !== 'idle') this.#since.set(dir, next)
    } catch (error) {
      said(`What is in ${basename(dir)} was not recorded, so it may be kept when its change is merged: ${error instanceof Error ? error.message : String(error)}`)
    }
  }

  /** Every file there that git does not keep, but for packages and caches: ignored or not, since a commit may change which. */
  async #listing(dir: string, known: Known | null, since: Since): Promise<Listing | 'many' | 'unread'> {
    const { system, git } = this.options
    const ran = await git(dir, ['ls-files', '--others', '--directory', '-z'])
    if (ran.code !== 0) return 'unread'
    const now: Listing = { files: new Map(), whole: new Set() }
    const left = ran.out.split('\0').filter(Boolean).map((path) => path.replace(/\/$/, ''))
    for (let path = left.pop(); path !== undefined; path = left.pop()) {
      if (generated(path)) continue
      const is = system.look(join(dir, path))
      if (!is) continue
      if (is.kind === 'folder') {
        if (wholeNow(path, known, since)) now.whole.add(path)
        else {
          const names = system.names(join(dir, path))
          if (!names) return 'unread'
          for (const name of names) left.push(`${path}/${name}`)
        }
        continue
      }
      if (now.files.size >= LOOKED_MOST) return 'many'
      const text = is.kind === 'file' && typed(path) && is.size <= 65_536 ? system.read(join(dir, path)) : null
      now.files.set(path, text === null ? `${is.kind}:${is.size}:${is.at}` : `text:${folderKey(text)}`)
    }
    return now
  }
}
