import { homedir } from 'node:os'
import { join } from 'node:path'

import { median, withSample, type PlannedStep } from '../engine/progress.ts'
import type { System } from './system.ts'

/**
 * How long each step of a try took before, per repository (Jalez/kehikko#773), in Try it's machine-level store:
 * `KEHIKOT_TRY_DIR` (a scratch location, protocol 2.169.0), else `Kehikot/try` in the machine directory. Nothing of a
 * project is kept here: a repository is a hash of its folder, and a step a key and the person's own words for it.
 */

/** Try it's machine-level folder. */
export function tryDir(env: Readonly<Record<string, string | undefined>>, platform: string = process.platform): string {
  if (env.KEHIKOT_TRY_DIR) return env.KEHIKOT_TRY_DIR
  // kehikot-storage: allow Try it's machine-level store (step timings, shared build caches, per-person recipes), in the machine directory the host uses
  const home = env.HOME || homedir()
  if (platform === 'darwin') return join(home, 'Library', 'Application Support', 'Kehikot', 'try')
  return join(env.XDG_DATA_HOME || join(home, '.local', 'share'), 'kehikot', 'try')
}

interface RepoTimings {
  steps: Record<string, number[]>
  /** The steps the last try took, in order: the plan of the next one until its recipe is read. */
  plan: PlannedStep[]
}

interface File {
  version: 1
  repos: Record<string, RepoTimings>
}

const MOST_REPOS = 200

export class Timings {
  #file: string
  #data: File | null = null
  constructor(private readonly system: System) {
    this.#file = join(tryDir(system.env), 'timings.json')
  }

  #load(): File {
    if (this.#data) return this.#data
    try {
      const read = JSON.parse(this.system.read(this.#file) ?? '') as File
      if (read && read.version === 1 && read.repos && typeof read.repos === 'object') this.#data = read
    } catch {
      /* none yet, or unreadable: start again */
    }
    this.#data ??= { version: 1, repos: {} }
    return this.#data
  }

  /** The usual time of each step of a repository that has a history. */
  expected(repo: string): Record<string, number> {
    const steps = this.#load().repos[repo]?.steps ?? {}
    const out: Record<string, number> = {}
    for (const [key, samples] of Object.entries(steps)) {
      const ms = median(samples)
      if (ms !== null) out[key] = ms
    }
    return out
  }

  plan(repo: string): PlannedStep[] {
    return this.#load().repos[repo]?.plan ?? []
  }

  /** One step took `ms`. */
  took(repo: string, key: string, ms: number): void {
    const data = this.#load()
    const one = (data.repos[repo] ??= { steps: {}, plan: [] })
    one.steps[key] = withSample(one.steps[key], ms)
    this.#save()
  }

  /** The steps this try took, as the next one's plan. */
  planned(repo: string, plan: readonly PlannedStep[]): void {
    const data = this.#load()
    const one = (data.repos[repo] ??= { steps: {}, plan: [] })
    one.plan = plan.slice(0, 40)
    const names = Object.keys(data.repos)
    for (const name of names.slice(0, Math.max(0, names.length - MOST_REPOS))) delete data.repos[name]
    this.#save()
  }

  #save(): void {
    try {
      this.system.folder(tryDir(this.system.env))
      this.system.write(this.#file, `${JSON.stringify(this.#data)}\n`)
    } catch {
      /* a guess is a nicety: a store that cannot be written costs only the guess */
    }
  }
}
