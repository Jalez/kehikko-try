import { keyOf, type Change } from './refs.ts'
import type { Draft, OpenView } from './recipe.ts'
import type { Fix } from './fixes.ts'
import type { PlannedStep, Step } from './progress.ts'
import type { Failure, RecipeFrom } from './report.ts'

/**
 * What a try is doing, as the server holds it and the page and an agent read it, and every word said about it.
 * Pure. Strings are plain text: never markup, never a link.
 */

/** How many tried changes are kept warm (worktree and installed packages) per repository. The person's pick. */
export const WARM_MOST = 2

export const PHASES = ['idle', 'fetching', 'checking-out', 'installing', 'starting', 'running', 'stopped', 'failed', 'needs-recipe'] as const
export type Phase = (typeof PHASES)[number]

/** Busy phases: something is being done and Stop stops it. */
export const BUSY: readonly Phase[] = ['fetching', 'checking-out', 'installing', 'starting']

export interface TryState {
  phase: Phase
  /** The change tried, or null before the first Try. */
  change: Change | null
  /** The commit it is at, once fetched. */
  sha: string | null
  /** When the phase started (ms since 1970): the seconds a busy phase has taken are read against it. */
  since: number
  /** Why it failed or stopped, in a sentence; null when there is nothing to say. */
  why: string | null
  /** The views, once running. */
  views: OpenView[]
  /** The tracker says the head moved since this was tried: "New commits · Refresh". */
  moved: boolean
  /** A draft recipe offered when the branch has none, for the person to accept. */
  draft: Draft | null
  /** The worktrees kept warm in this repository, newest first, by folder name. */
  warm: string[]
  /** The last lines a process or an install printed, for whoever wants to see why. */
  log: string[]
  /** The steps taken so far while starting, the one running last (Jalez/kehikko#773). */
  steps: Step[]
  /** Every step this try will take, in order: the recipe's, or the last try's until it is read. */
  plan: PlannedStep[]
  /** The usual time of each step of this repository that has a history, by key (`server/timings.ts`). */
  expected: Record<string, number>
  /** While it waits for a recipe: one appeared, in the branch, the checkout or Try it's own keeping. */
  found: boolean
  /** The files the recipe names (first-run credentials), each where it is now; shown only on the person's press. */
  files: { name: string; path: string }[]
  /** The run's scratch folder, opened on the person's press ("Open data folder"); null before it runs. */
  data: string | null
  /** The step that failed, its exit code and last lines (Jalez/kehikko#777); null unless it failed in a step. */
  failure: Failure | null
  /** The recipe in use and where it came from, once read. */
  recipe: { text: string; from: RecipeFrom } | null
  /** What it takes of the work queue, said before it starts: "3 ports in one Queue lease, as yours" (Jalez/kehikko#779). */
  takes: string | null
  /** What became of telling the kehikko's agent about this failure: by itself once, or on the person's press. */
  reported: { by: 'auto' | 'person'; outcome: 'sent' | 'declined'; why: string } | null
  /** When it failed: what would fix it, each the recipe with one change, taken with one press. */
  fixes: Fix[]
  /** The last head fetched ahead of a Try for this kehikko's pick (`server/ahead.ts`): `gh-7 <commit>`. Its hunks can be read. */
  fetched: string | null
  /** What became of a tried change's worktree once it was merged or closed, in a line, by the change's `keyOf` (`server/settled.ts`). */
  gone: Record<string, string>
}

export const IDLE: TryState = { phase: 'idle', change: null, sha: null, since: 0, why: null, views: [], moved: false, draft: null, warm: [], log: [], steps: [], plan: [], expected: {}, found: false, files: [], data: null, failure: null, recipe: null, reported: null, takes: null, fixes: [], fetched: null, gone: {} }

/** The warm list after `key` was tried: it first, at most `most`; and what fell off, to remove. */
export function warmAfter(list: readonly string[], key: string, most: number = WARM_MOST): { list: string[]; dropped: string[] } {
  const next = [key, ...list.filter((one) => one !== key)]
  return { list: next.slice(0, most), dropped: next.slice(most) }
}

const seconds = (since: number, now: number) => Math.max(0, Math.round((now - since) / 1000))

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/**
 * The state in a few words: "Installing… 40 s", "Running on 3 views". With `now` null (the header, which is not
 * declared again every second), a busy phase says no seconds: "Installing…".
 */
export function stateSaid(state: TryState, now: number | null): string | null {
  const took = now === null ? '' : ` ${seconds(state.since, now)} s`
  switch (state.phase) {
    case 'idle':
      return null
    case 'fetching':
      return `Fetching…${took}`
    case 'checking-out':
      return `Checking out…${took}`
    case 'installing':
      return `Installing…${took}`
    case 'starting':
      return `Starting…${took}`
    case 'running':
      return state.moved ? 'New commits' : `Running on ${plural(state.views.length, 'view')}`
    case 'stopped':
      return 'Stopped'
    case 'failed':
      return 'Failed'
    case 'needs-recipe':
      return 'Needs a recipe'
  }
}

/** What the change is, for a person: "#91 The title" on GitHub, "!340 The title" on GitLab. */
export function changeSaid(change: Pick<Change, 'tracker' | 'number' | 'title' | 'local'>): string {
  if (change.local) return change.title
  return `${change.tracker === 'gitlab' ? '!' : '#'}${change.number} ${change.title}`.trim()
}

/** The sentence under the header: what is happening, and what to do. */
export function lineSaid(state: TryState): string {
  const what = state.change ? changeSaid(state.change) : ''
  switch (state.phase) {
    case 'idle':
      return 'Pick one pull or merge request on the kehikko, then press Try.'
    case 'fetching':
      return `Fetching ${what}.`
    case 'checking-out':
      return `Checking out ${what} in a worktree of its own.`
    case 'installing':
      return `Installing what ${what} needs. The first time takes longest; after that the package cache is used.`
    case 'starting':
      return `Starting ${what} on scratch data.`
    case 'running':
      return state.moved
        ? `${what} has new commits since you tried it. Press Refresh to try them; nothing restarts on its own.`
        : `${what} is running on scratch data. Open a view from the header.`
    case 'stopped':
      return (state.change && state.gone[keyOf(state.change)]) ?? state.why ?? `${what} is stopped. Its worktree is kept warm, so Try again is quick.`
    case 'failed':
      return state.why ?? `${what} could not be started.`
    case 'needs-recipe':
      if (state.found) return `Recipe found for ${what}: press Try again.`
      return state.draft
        ? `${what} has no recipe. Here is a guess from what the repository says: check it, then keep it for yourself or write it to the repository for a pull request.`
        : `${what} has no recipe (.kehikot/try/recipe.json or kehikot.try.json), and nothing in the repository says how to start it. Add one to the repository.`
  }
}
