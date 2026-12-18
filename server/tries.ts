import { dirname, basename, join } from 'node:path'

import { createHash } from 'node:crypto'

import { TRY_RECIPE_FILE, TRY_RECIPE_FILES, WORK_COMMAND, WORK_PORTS, leaseLineFor, scratchEnv, scratchFolders, type MadeCheckout, type TryRecipe } from 'kehikot-module-protocol'

import { envOf, planOf, readRecipe, recipeText, viewsAt } from '../engine/recipe.ts'
import { detect, gather, type Draft, type Looked } from '../engine/detect.ts'
import { fixesFor } from '../engine/fixes.ts'
import { headRefOf, hereSaid, keptRefOf, keyOf, remoteFor, remoteForRepo, remotesIn, slugOf, type Change, type Here } from '../engine/refs.ts'
import { BUSY, IDLE, WARM_MOST, changeSaid, type TryState } from '../engine/state.ts'
import { Ahead, Turns } from './ahead.ts'
import { Settled, type Outcome } from './settled.ts'
import { folderKey, quoted, type Child, type System } from './system.ts'
import { Timings, tryDir } from './timings.ts'
import type { PlannedStep } from '../engine/progress.ts'
import { failureKey, reportOf, type RecipeFrom } from '../engine/report.ts'
import { TOOL_FILES, cacheEnvOf, toolEnvOf, type Managers, type ToolEnv } from '../engine/environment.ts'

/**
 * The engine: one try per kehikko, the worktrees kept warm per repository, and the processes of a run.
 *
 * - A try is the person's press, always (the page asks only from Try, Refresh or Accept). An agent reads it and
 *   never starts one: the MCP door has no tool that does.
 * - Its checkout is a worktree of its own (`<repo>-worktrees.noindex/try-<gh|gl>-<n>`), detached at the change's
 *   head, never committed to or pushed from, apart from any agent's worktree of the same branch.
 * - Every process runs on scratch (the protocol's `scratchEnv`) and gets its port from the work queue's lease line,
 *   found through the host (`services.find`), never by name. Installs run with the person's own environment, so the
 *   package manager's cache is used, through the queue's install line when it has one.
 * - A pick alone only gets its change's head here (`ahead.ts`): git, and nothing that runs the app.
 * - Nothing runs on a timer: a run stops on Stop, on a switch to another change, and when the last page of its
 *   kehikko goes. At most `WARM_MOST` worktrees are kept per repository; the oldest goes when a newer one
 *   is tried, and one whose change is merged or closed goes then. Both only by `settled.ts`: what Try it made, with
 *   nothing of the person's in it, never while anything uses it.
 */

/** What the work queue offers, from its `work.queue` descriptor: the lines a command goes into, `{command}` in each. */
export interface QueueLines {
  name: string
  lease?: string
  install?: string
  /** What fills `{person}` in `lease` on the person's own press (protocol 2.170.0). */
  personFlag?: string
}

/** What a try will take of the work queue, in words, said before it starts (Jalez/kehikko#779). */
export function takesSaid(count: number, queue: QueueLines | null, person = true): string {
  const ports = `${count} port${count === 1 ? '' : 's'}`
  if (queue?.lease?.includes(WORK_PORTS)) return `${ports} in one ${queue.name} lease${queue.personFlag && person ? ', as yours (not counted against agents)' : ''}`
  if (queue?.lease) return `${ports}, one ${queue.name} lease each (this ${queue.name} leases one port per lease)`
  return `${ports}, free ones (no work queue leases ports here)`
}

export interface TriesOptions {
  system: System
  /** The work queue here, asked of the host for a project; null when there is none. */
  queue(project: string): Promise<QueueLines | null>
  /** Told whenever a kehikko's state changes. */
  changed?(key: string): void
  /** Told when what every kehikko of a project shows changes: what became of a worktree. */
  told?(project: string): void
  /** How long a process may take to answer before the run is called failed, in ms. */
  readyWithinMs?: number
  /** Where step timings are kept; default Try it's machine-level store (`timings.ts`). */
  timings?: Timings
  /**
   * Tell the kehikko's agent (Jalez/kehikko#777): the agent module's sessions at that kehikko, through the host
   * (`messages.tell` to the kehikko's place). Plain text; it only tells.
   */
  report?(project: string, kehikko: string, text: string): Promise<{ sent: boolean; why: string }>
  /** The host's tracker reading of these refs in a project, as `tracker.get` answers it; null when it cannot be read. */
  reading?(project: string, refs: readonly string[]): Promise<unknown>
  /** A line for this module's own log: what the page does not need to say. */
  said?(line: string): void
  /** The worktrees the host made for the project's spaces (`checkouts.list`); null when it does not answer. */
  checkouts?(project: string): Promise<readonly MadeCheckout[] | null>
}

/**
 * The files an install reads, at a checkout's root: what runs in place is installed again when one of them changes,
 * committed or not.
 */
const INSTALL_INPUTS = ['package.json', 'bun.lock', 'bun.lockb', 'package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'requirements.txt', 'poetry.lock', 'uv.lock', 'Pipfile.lock', 'Gemfile.lock', 'go.sum', 'Cargo.lock']

/** A step's failure, with the exit code a command ended with. */
class StepFailed extends Error {
  constructor(
    message: string,
    readonly exit: number | null,
  ) {
    super(message)
  }
}

interface Run {
  id: number
  state: TryState
  children: Child[]
  /** Set when Stop or a switch ended it, so an exit that follows is not called a failure. */
  ending: boolean
  /** While it waits for a recipe: stops watching for one to appear. */
  unwatch: (() => void) | null
  /** Where it stands: its project and kehikko, for a report. */
  project: string
  kehikko: string | null
  /** The failures already told to the agent by themselves (`failureKey`): each once. */
  told: Set<string>
  /** The host's pass for the person's press that started it, spent by the work queue when it takes the lease. */
  personPass: string | null
  /** The repository's timing key, once its folder is known. */
  repo: string | null
  /** A log line waits to be told with the next ones (`#log`). */
  telling: ReturnType<typeof setTimeout> | null
  /** The try's checkout, once its place is known: where a failure's fix reads `.env.example` and the stack. */
  dir?: string
  /** The file the recipe in use was read from, when a fix may be written there: the checkout's or the person's own, never the branch's. */
  recipeAt?: string | null
  /** It runs in the space's own checkout, in place: nothing of Try it's own is recorded or removed there. */
  inPlace?: boolean
}

const LOG_MOST = 60

const projectOf = (key: string): string => key.split('\u0000')[0]!
const READY_EVERY_MS = 500

export class Tries {
  #runs = new Map<string, Run>()
  #next = 1
  readonly #timings: Timings
  /** One git operation at a time in a worktree, and one fetch at a time of a change. */
  readonly #turns = new Turns()
  readonly #ahead: Ahead
  readonly #settled: Settled
  /** What uses each change's worktree: a press being carried out (an install outlives Stop), and each process not ended. */
  #held = new Map<string, number>()
  /** What became of worktrees in each project, by change: `TryState.gone`. */
  #gone = new Map<string, Record<string, string>>()
  constructor(readonly options: TriesOptions) {
    this.#timings = options.timings ?? new Timings(options.system)
    this.#ahead = new Ahead({
      system: options.system,
      turns: this.#turns,
      using: (slug) => [...this.#runs.values()].some((run) => !['idle', 'stopped', 'failed'].includes(run.state.phase) && run.state.change !== null && slugOf(run.state.change) === slug),
      arrived: (key) => options.changed?.(key),
      blocked: (dir, sha) => this.#settled.blocked(dir, sha),
      moved: (dir, change, sha) => this.#settled.moved(dir, change, sha),
      said: (line) => options.said?.(line),
    })
    this.#settled = new Settled({
      system: options.system,
      turns: this.#turns,
      using: (slug) => this.#held.has(slug),
      reading: async (project, refs) => options.reading?.(project, refs) ?? null,
      became: (outcome) => this.#became(outcome),
      open: (project, change) => this.#say(project, keyOf(change), null),
      said: (line) => options.said?.(line),
    })
  }

  /** The key one kehikko's try is kept under. */
  static key(project: string, kehikko: string | null): string {
    return `${project}\u0000${kehikko ?? ''}`
  }

  state(key: string): TryState {
    return { ...(this.#runs.get(key)?.state ?? IDLE), fetched: this.#ahead.fetched(key), gone: this.#gone.get(projectOf(key)) ?? {} }
  }

  /** What is picked on a kehikko now, null for nothing: its head is fetched ahead of a Try, where one was tried before. */
  pick(project: string, kehikko: string | null, change: Change | null): void {
    this.#ahead.pick(Tries.key(project, kehikko), project, change)
  }

  /** When every pick said so far is fetched, or dropped. */
  picked(): Promise<void> {
    return this.#ahead.settled()
  }

  /** The host's tracker reading moved, as a page of this project heard: a tried change it says is merged or closed is cleaned up. */
  reread(project: string): void {
    this.#settled.reread(project)
  }

  /** When every clean-up asked so far is done, or waits for a run to end. */
  settled(): Promise<void> {
    return this.#settled.settled()
  }

  #became({ project, top, slug, change, removed, said }: Outcome): void {
    if (this.#gone.get(project)?.[keyOf(change)] === said) return
    this.options.said?.(said)
    if (removed) {
      for (const run of this.#runs.values()) {
        if (run.repo === folderKey(top)) run.state = { ...run.state, warm: run.state.warm.filter((one) => one !== slug) }
      }
    }
    this.#say(project, keyOf(change), said)
  }

  /** Say what became of a change's worktree on every page of a project; null takes it back. */
  #say(project: string, change: string, said: string | null): void {
    const { [change]: before, ...others } = this.#gone.get(project) ?? {}
    if (before === (said ?? undefined)) return
    this.#gone.set(project, said === null ? others : { ...others, [change]: said })
    this.options.told?.(project)
  }

  /** Something uses a change's worktree until what this returns is called. */
  #hold(change: Change): () => void {
    const slug = slugOf(change)
    this.#held.set(slug, (this.#held.get(slug) ?? 0) + 1)
    const release = () => {
      const left = this.#held.get(slug)! - 1
      if (left > 0) return void this.#held.set(slug, left)
      /* The last one: still in use until the files it left are looked at. */
      if (this.#settled.unseen(slug)) return void this.#settled.ended(slug).finally(release)
      this.#held.delete(slug)
      this.#settled.freed()
    }
    return release
  }

  /** A process of a run started: its worktree is in use until it has ended, whoever stopped it. */
  #add(run: Run, child: Child): void {
    run.children.push(child)
    if (run.state.change) void child.exited.finally(this.#hold(run.state.change))
  }

  /** Every kehikko's try in a project, for an agent's read. */
  inProject(project: string): { kehikko: string; state: TryState }[] {
    return [...this.#runs.entries()].filter(([key]) => projectOf(key) === project).map(([key]) => ({ kehikko: key.split('\u0000')[1] ?? '', state: this.state(key) }))
  }

  #set(key: string, run: Run, patch: Partial<TryState>): void {
    if (this.#runs.get(key) !== run) return
    run.state = { ...run.state, ...patch }
    /* A failure is read once, when it happens: the fixes it shows, each one press. Never on a timer. */
    if (patch.phase === 'failed' && patch.fixes === undefined) run.state = { ...run.state, fixes: this.#fixesOf(run) }
    else if (patch.phase !== undefined && patch.phase !== 'failed' && patch.fixes === undefined) run.state = { ...run.state, fixes: [] }
    this.options.changed?.(key)
  }

  /** A line printed. Told with the lines that follow it within a tenth of a second: an install prints thousands. */
  #log(key: string, run: Run, text: string): void {
    if (this.#runs.get(key) !== run) return
    run.state = { ...run.state, log: [...run.state.log, text].slice(-LOG_MOST) }
    if (run.telling) return
    run.telling = setTimeout(() => {
      run.telling = null
      if (this.#runs.get(key) === run) this.options.changed?.(key)
    }, 100)
  }

  /**
   * One step of starting (Jalez/kehikko#773): said in the log and the steps as it begins, its time kept for this
   * repository when it ends well, so the next try can guess what is left.
   */
  async #step<T>(key: string, run: Run, step: PlannedStep, work: () => Promise<T>): Promise<T> {
    const { system } = this.options
    const startedAt = system.now()
    this.#log(key, run, `→ ${step.label}`)
    this.#set(key, run, { steps: [...run.state.steps, { ...step, startedAt, endedAt: null }] })
    let out: T
    try {
      out = await work()
    } catch (error) {
      /* The step that failed, kept for the report: its exit code, and what it printed since it began. */
      if (this.#runs.get(key) === run && !run.ending) this.#failed(run, step, error instanceof StepFailed ? error.exit : null)
      throw error
    }
    if (this.#runs.get(key) !== run) return out
    const endedAt = system.now()
    this.#set(key, run, { steps: run.state.steps.map((one) => (one.key === step.key && one.endedAt === null ? { ...one, endedAt } : one)) })
    if (run.repo && !run.ending) this.#timings.took(run.repo, step.key, endedAt - startedAt)
    return out
  }

  /** Stop what runs for this kehikko. The worktree stays warm. */
  stop(key: string, why: string | null = null): void {
    const run = this.#runs.get(key)
    if (!run) return
    run.ending = true
    run.unwatch?.()
    run.unwatch = null
    for (const child of run.children) child.stop()
    run.children = []
    /* From here on a file that appears is the person's, also while an install or a process is still ending. */
    if (run.dir && !run.inPlace) void this.#settled.up(run.dir)
    if (run.state.phase === 'idle' || run.state.phase === 'needs-recipe') return
    this.#set(key, run, { phase: 'stopped', since: this.options.system.now(), why, views: [] })
  }

  /** Stop every run: the module is going. */
  stopAll(): void {
    this.#ahead.drop()
    this.#settled.close()
    for (const key of this.#runs.keys()) this.stop(key)
  }

  /** The person's Try (or Refresh): stop what runs here, fetch the change's head, and start it. */
  /**
   * The person's Try (or Refresh). `personPass`: the host's pass for their own press (protocol 2.170.0), handed to the
   * work queue with the one lease, which asks the host before counting it as theirs. Without one, the lease is an
   * agent's, held to the agents' limit.
   */
  async try(project: string, kehikko: string | null, change: Change, personPass: string | null = null): Promise<void> {
    const key = Tries.key(project, kehikko)
    this.stop(key)
    const { system } = this.options
    const run: Run = { id: this.#next++, state: { ...IDLE, change, phase: 'fetching', since: system.now() }, children: [], ending: false, repo: null, telling: null, unwatch: null, project, kehikko, told: new Set(), personPass }
    this.#runs.set(key, run)
    const done = this.#hold(change)
    this.#say(project, keyOf(change), null)
    this.options.changed?.(key)
    try {
      /* However it went, what its steps wrote is looked at now; after a failure, before the person hears of it. */
      await this.#go(key, run, project, change).finally(() => run.dir && !run.inPlace && this.#settled.up(run.dir))
    } catch (error) {
      if (this.#runs.get(key) === run && !run.ending) {
        for (const child of run.children) child.stop()
        run.children = []
        this.#set(key, run, { phase: 'failed', since: system.now(), why: error instanceof Error ? error.message : String(error) })
        void this.#report(key, run, 'auto')
      }
    } finally {
      done()
    }
  }

  /** The person accepted the draft: it becomes the recipe in their own checkout, where an agent can commit it. Then Try. */
  /**
   * The person accepted the draft. `mine`: Try it keeps it for them, for this repository, in its own store, whatever
   * the repository ignores (Jalez/kehikko#773). `repository`: it is written to their checkout where it can be
   * committed: `.kehikot/try/recipe.json`, or `kehikot.try.json` at the root when the repository ignores `.kehikot/`.
   * Then Try.
   */
  async accept(project: string, kehikko: string | null, where: 'mine' | 'repository' = 'repository', choice: number | null = null): Promise<string | null> {
    const key = Tries.key(project, kehikko)
    const run = this.#runs.get(key)
    if (!run || run.state.phase !== 'needs-recipe' || !run.state.draft || !run.state.change) return 'There is no draft to accept.'
    const question = run.state.draft.question
    if (question && (choice === null || !question.choices[choice])) return `Answer first: ${question.text}`
    const chosen = question && choice !== null ? question.choices[choice]!.recipe : run.state.draft.recipe
    const { system } = this.options
    const top = await this.#top(project)
    if (where === 'mine') {
      const file = this.#mineFile(top)
      system.folder(dirname(file))
      system.write(file, recipeText(chosen))
    } else {
      /* What runs in the space's worktree gets its recipe there, where that space's work is committed. */
      const at = run.inPlace && run.dir ? run.dir : top
      const ignored = (await system.run(['git', 'check-ignore', '-q', TRY_RECIPE_FILE], { cwd: at })).code === 0
      const name = ignored ? TRY_RECIPE_FILES[1] : TRY_RECIPE_FILE
      const file = join(at, name)
      if (system.exists(file)) return `${name} is already in your checkout.`
      system.folder(dirname(file))
      system.write(file, recipeText(chosen))
    }
    system.remove(this.#proposalFile(top))
    await this.try(project, kehikko, run.state.change)
    return null
  }

  /**
   * The person's press on one fix of a failed try: the recipe with that change, written where it was read (their
   * checkout or Try it's keeping for them), then Try again. The branch's own recipe is the branch's: not written.
   */
  async fix(project: string, kehikko: string | null, at: number): Promise<string | null> {
    const key = Tries.key(project, kehikko)
    const run = this.#runs.get(key)
    const fix = run?.state.phase === 'failed' ? run.state.fixes[at] : undefined
    if (!run || !fix || !run.state.change) return 'There is no such fix to take.'
    if (!run.recipeAt) return 'The recipe is the branch\'s own: change it in the branch.'
    const { system } = this.options
    system.folder(dirname(run.recipeAt))
    system.write(run.recipeAt, recipeText(fix.recipe))
    await this.try(project, kehikko, run.state.change)
    return null
  }

  /**
   * An agent's recipe for a repository, kept as a proposal (never run): shown in place of the draft when a try waits
   * for a recipe, and as a fix when the try failed. The person takes it with one press, or not. Answers what became of it.
   */
  async propose(project: string, recipe: TryRecipe, why: string): Promise<string> {
    const { system } = this.options
    const top = await this.#top(project)
    const file = this.#proposalFile(top)
    const from = `An agent proposed this: ${why.trim().slice(0, 300) || 'no reason given'}.`
    system.folder(dirname(file))
    system.write(file, JSON.stringify({ from, recipe }))
    const said: string[] = [`Kept for ${top}. Nothing runs until the person takes it.`]
    for (const [key, run] of this.#runs) {
      if (run.project !== project) continue
      if (run.state.phase === 'needs-recipe') {
        this.#set(key, run, { draft: { recipe, from, guess: true, notes: [] } })
        said.push(`Shown on kehikko ${run.kehikko ?? '(none)'} in place of the draft, with "Use this recipe".`)
      } else if (run.state.phase === 'failed' && run.recipeAt) {
        this.#set(key, run, { fixes: [{ label: 'Use the agent\'s recipe', why: from, recipe }, ...run.state.fixes].slice(0, 4) })
        said.push(`Offered on kehikko ${run.kehikko ?? '(none)'} as a fix of the failed try.`)
      }
    }
    return said.join(' ')
  }

  /** A draft for a project before anything is tried there (read_try): what detection makes of the person's checkout. */
  async draftFor(project: string): Promise<Draft | null> {
    return detect(gather(this.#looked(await this.#top(project))))
  }

  #proposalFile(top: string): string {
    return join(tryDir(this.options.system.env), 'proposals', `${folderKey(top)}.json`)
  }

  #proposal(top: string): Draft | null {
    try {
      const kept = JSON.parse(this.options.system.read(this.#proposalFile(top)) ?? 'null') as { from?: unknown; recipe?: unknown } | null
      const read = kept ? readRecipe(JSON.stringify(kept.recipe)) : null
      return read?.ok && typeof kept?.from === 'string' ? { recipe: read.recipe, from: kept.from, guess: true, notes: [] } : null
    } catch {
      return null
    }
  }

  /** The computer as detection sees it, rooted at one checkout. */
  #looked(dir: string): Looked {
    const { system } = this.options
    return {
      read: (path) => system.read(join(dir, path)),
      exists: (path) => system.exists(join(dir, path)),
      folders: (path) => system.folders(join(dir, path)).map((one) => one.name),
    }
  }

  /** The fixes a failed run shows: read from its failure, the recipe in use and the checkout's `.env.example`. */
  #fixesOf(run: Run) {
    const text = run.state.recipe?.text
    const read = text ? readRecipe(text) : null
    if (!read?.ok || !run.dir || !run.recipeAt) return []
    const { system } = this.options
    const tree = gather(this.#looked(run.dir))
    return fixesFor({
      recipe: read.recipe,
      failure: run.state.failure,
      why: run.state.why,
      envExample: system.read(join(run.dir, '.env.example')) ?? system.read(join(run.dir, '.env.sample')),
      install: detect(tree)?.recipe.install ?? [],
    })
  }

  /** The recipe Try it keeps for the person for one repository (Jalez/kehikko#773): in its machine-level store. */
  #mineFile(top: string): string {
    return join(tryDir(this.options.system.env), 'recipes', `${folderKey(top)}.json`)
  }

  /** Every place a recipe may be for a try, in the order they are read: the branch's, the checkout's, the person's own. */
  #recipePlaces(dir: string, top: string): string[] {
    return [...TRY_RECIPE_FILES.map((name) => join(dir, name)), ...TRY_RECIPE_FILES.map((name) => join(top, name)), this.#mineFile(top)]
  }

  /** The tracker read the change again: mark "New commits" when its head moved. Never restarts anything. */
  seen(key: string, moved: boolean): void {
    const run = this.#runs.get(key)
    if (run && run.state.moved !== moved) this.#set(key, run, { moved })
  }

  /** A step failed: its words, exit code and the lines the log has since it began (or that are its process's). */
  #failed(run: Run, step: PlannedStep, exit: number | null, prefix: string | null = null): void {
    const log = run.state.log
    const began = log.lastIndexOf(`→ ${step.label}`)
    const lines = (prefix ? log.filter((line) => line.startsWith(prefix)) : log.slice(began + 1)).slice(-30)
    run.state = { ...run.state, failure: { key: step.key, label: step.label, exit, lines } }
  }

  /**
   * Tell the kehikko's agent about a failed try (Jalez/kehikko#777): by itself once per failure (`auto`), or again on
   * the person's press. Only the agent sessions at that kehikko hear it; it only tells.
   */
  async #report(key: string, run: Run, by: 'auto' | 'person'): Promise<void> {
    const report = this.options.report
    if (!report || run.state.phase !== 'failed') return
    if (!run.kehikko) {
      this.#set(key, run, { reported: { by, outcome: 'declined', why: 'This page names no kehikko, so there is no agent to tell.' } })
      return
    }
    const once = failureKey(run.state, run.state.failure ?? { key: 'before-any-step' })
    if (by === 'auto') {
      if (run.told.has(once)) return
      run.told.add(once)
    }
    const text = reportOf(run.state, run.project)
    const answer = await report(run.project, run.kehikko, text).catch((error: unknown) => ({ sent: false, why: error instanceof Error ? error.message : String(error) }))
    this.#set(key, run, { reported: { by, outcome: answer.sent ? 'sent' : 'declined', why: answer.why } })
  }

  /** The person's "Fix with agent": the same report, sent again whatever was sent before. */
  async reportNow(key: string): Promise<string | null> {
    const run = this.#runs.get(key)
    if (!run || run.state.phase !== 'failed') return 'Nothing has failed, so there is nothing to send.'
    if (!this.options.report) return 'This Try it cannot reach an agent.'
    await this.#report(key, run, 'person')
    return run.state.reported?.outcome === 'sent' ? null : (run.state.reported?.why ?? 'It was not sent.')
  }

  /** Whether this run is still the one for its kehikko and nobody stopped it. */
  #live(key: string, run: Run): boolean {
    return this.#runs.get(key) === run && !run.ending
  }

  async #git(args: string[], cwd: string, what: string): Promise<string> {
    const ran = await this.options.system.run(['git', ...args], { cwd })
    /* Files git will not write over are named above its last word. */
    const over = /would be overwritten by checkout:\n((?:\t.*\n)+)/.exec(ran.err)?.[1]
    if (over) throw new Error(`${what}: it would write over ${over.trim().split(/\n\t/).slice(0, 3).join(', ')} in ${cwd}. Move or delete it, then press Try again.`)
    if (ran.code !== 0) throw new Error(`${what}: ${(ran.err || ran.out).trim().split('\n').slice(-1)[0] ?? 'git failed'}`)
    return ran.out.trim()
  }

  async #top(project: string): Promise<string> {
    return this.#git(['rev-parse', '--show-toplevel'], project, `${project} is not a git repository`)
  }

  async #remotes(top: string): Promise<Record<string, string>> {
    return remotesIn(await this.#git(['remote', '-v'], top, 'Could not read the remotes'))
  }

  async #go(key: string, run: Run, project: string, change: Change): Promise<void> {
    const { system } = this.options
    const top = await this.#top(project)
    /* What the last try of this repository took, and how long each step usually takes: the guess until the recipe is read. */
    run.repo = folderKey(top)
    this.#set(key, run, { plan: this.#timings.plan(run.repo), expected: this.#timings.expected(run.repo) })
    const remotes = await this.#remotes(top)
    const shelf = `${top}-worktrees.noindex`
    const slug = slugOf(change)
    let sha: string
    let dir: string
    if (change.local) {
      /* The space's own checkout, run where it is: nothing fetched, checked out, recorded or removed there. */
      const here = await this.#here(project, top, change.local)
      run.inPlace = true
      run.dir = dir = here.dir
      this.#set(key, run, { change: { ...change, title: hereSaid(here.here), local: here.here } })
      this.#log(key, run, `Runs in ${dir}.`)
      sha = await this.#git(['rev-parse', '--verify', 'HEAD^{commit}'], dir, `${dir} has no commit to run`)
      this.#set(key, run, { sha })
    } else {
      const remote = remoteFor(remotes, change.host, change.repo)
      if (!remote) throw new Error(`${changeSaid(change)} is in ${change.repo}, and this project's folder is not a clone of it.`)

      /* Fetch the head the tracker keeps for the change (forks too), into a ref of our own: no branch moves. */
      const kept = keptRefOf(change)
      sha = await this.#step(key, run, { key: 'fetch', label: `Fetching ${changeSaid(change)}` }, () =>
        this.#ahead.join(top, change, async () => {
          await this.#git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', remote, `+${headRefOf(change)}:${kept}`], top, `Could not fetch ${changeSaid(change)}`)
          return this.#git(['rev-parse', kept], top, 'Could not read the fetched head')
        }),
      )
      if (!this.#live(key, run)) return

      /* Its own worktree, detached at that commit. */
      this.#set(key, run, { phase: 'checking-out', since: system.now(), sha })
      dir = join(shelf, slug)
      run.dir = dir
      /* One being removed right now is gone first, and made again. From the press on, none is (`#hold`). */
      await this.#turns.take(dir, async () => undefined)
      if (system.exists(join(dir, '.git'))) {
        await this.#step(key, run, { key: 'checkout:move', label: `Moving the worktree to ${sha.slice(0, 7)}` }, () =>
          this.#turns.take(dir, async () => {
            const blocked = await this.#settled.pressed(dir, sha)
            if (blocked) throw new Error(blocked)
            await this.#git(['checkout', '--quiet', '--detach', sha], dir, 'Could not move the worktree to the new head')
            await this.#settled.moved(dir, change, sha)
          }),
        )
      } else {
        system.folder(shelf)
        await this.#step(key, run, { key: 'checkout:new', label: `Making the worktree ${slug}` }, () =>
          this.#turns.take(dir, async () => {
            await this.#git(['worktree', 'add', '--quiet', '--detach', dir, sha], top, 'Could not make the worktree')
            await this.#settled.made(dir, change, sha)
          }),
        )
      }
      /* Touch it, so it reads as the newest; then, beside this Try and never forced, the oldest over the limit goes. */
      await system.run(['touch', dir], { cwd: top })
      this.#settled.limit(project, top, slug, WARM_MOST, (warm, line) => {
        if (line) {
          this.#log(key, run, line)
          this.options.said?.(line)
        }
        this.#set(key, run, { warm })
      })
    }
    if (!this.#live(key, run)) return

    /* The recipe: the branch's own (either committed place), else the person's checkout's, else the one Try it keeps
       for them, else a draft to accept. */
    const places = this.#recipePlaces(dir, top)
    const own = places.reduce<ReturnType<typeof readRecipe>>((found, path) => found ?? readRecipe(system.read(path)), null)
    if (own === null) {
      /* Read once, now that a change without a recipe is tried: an agent's proposal first, else what the stack says. */
      const draft = this.#proposal(top) ?? detect(gather(this.#looked(dir)))
      this.#set(key, run, { phase: 'needs-recipe', since: system.now(), draft, found: false })
      /* A recipe written after the press is noticed, and said, never run on its own: "Recipe found: press Try again". */
      run.unwatch = system.watch(places, () => {
        if (this.#runs.get(key) !== run || run.state.found) return
        if (places.some((path) => readRecipe(system.read(path))?.ok === true)) this.#set(key, run, { found: true })
      })
      return
    }
    /* Where it came from, for a report: the branch's two places, the checkout's two, then the person's own. */
    const at = places.findIndex((path) => readRecipe(system.read(path)) !== null)
    const from: RecipeFrom = at < 2 ? 'branch' : at < 4 ? 'checkout' : 'mine'
    run.recipeAt = from === 'branch' ? null : places[at]!
    if (!own.ok) {
      this.#set(key, run, { recipe: { text: system.read(places[at]!) ?? '', from } })
      throw new Error(own.why)
    }
    const recipe = own.recipe
    this.#set(key, run, { recipe: { text: recipeText(recipe), from } })

    /* The app it is seen inside, from its own recipe, in a checkout of its own. */
    const queue = await this.options.queue(project)
    let within: { recipe: TryRecipe; dir: string; sha: string } | null = null
    if (recipe.within) {
      const withinRecipe = recipe.within
      within = await this.#step(key, run, { key: 'within', label: `Checking out ${withinRecipe.repo} at ${withinRecipe.ref}` }, () => this.#within(top, remotes, shelf, change, withinRecipe))
      if (!this.#live(key, run)) return
    }

    /* Install, once per commit per checkout, with the person's own environment (the package manager's cache). */
    const scratchHome = join(system.scratchBase, folderKey(top))
    /* Now every step left is known: the plan, for the bar and the guess. */
    /* What runs in place is installed again when what an install reads changed there, committed or not. */
    const stamp = run.inPlace ? this.#inputsOf(dir, sha) : sha
    /* The project folder is the person's main checkout: run with what is there, never installed into. */
    const ownInstall = run.inPlace && change.local && run.state.change?.local?.at === 'project' ? { ...recipe, install: [] } : recipe
    if (ownInstall !== recipe && recipe.install.length > 0) this.#log(key, run, 'Nothing is installed in the project folder: it runs with what is there.')
    const installs = (owner: TryRecipe, root: string, home: string, prefix: string): PlannedStep[] => {
      if (system.read(join(home, 'installed'))?.trim() === (owner === recipe ? stamp : within?.sha)) return []
      const warmth = system.exists(join(root, 'node_modules')) ? 'warm' : 'cold'
      return owner.install.map((line, at) => ({ key: `${prefix}install:${at}:${warmth}`, label: `Installing: ${line}` }))
    }
    const withinHome = within ? join(scratchHome, `within-${folderKey(within.dir)}`) : ''
    const ahead: PlannedStep[] = [
      ...(within ? installs(within.recipe, within.dir, withinHome, 'within-') : []),
      ...installs(ownInstall, dir, join(scratchHome, slug), ''),
      ...planOf(recipe, within?.recipe ?? null).map((planned) => ({ key: `process:${planned.name}`, label: `Starting ${planned.name}` })),
    ]
    this.#set(key, run, { plan: [...run.state.steps.map(({ key: k, label }) => ({ key: k, label })), ...ahead] })
    /* What it will take of the work queue, said before anything starts (Jalez/kehikko#779). */
    const takes = takesSaid(planOf(recipe, within?.recipe ?? null).length, queue, run.personPass !== null)
    this.#log(key, run, `Takes ${takes}.`)
    this.#set(key, run, { takes })
    this.#set(key, run, { phase: 'installing', since: system.now() })
    /* The tools each checkout pins, through the person's version manager; the shared build caches (#773, part 3). */
    const managers = await this.#managers()
    const toolsAt = (root: string) => toolEnvOf(TOOL_FILES.filter((name) => system.exists(join(root, name))), managers, root, system.env.HOME ?? '', system.env)
    const ownTools = toolsAt(dir)
    const withinTools = within ? toolsAt(within.dir) : null
    for (const said of new Set([ownTools.said, withinTools?.said].filter((one): one is string => typeof one === 'string'))) this.#log(key, run, said)
    const caches = (owner: TryRecipe) => cacheEnvOf(owner.cache, tryDir(system.env), run.repo ?? 'repo')
    for (const folder of [...Object.values(caches(recipe)), ...(within ? Object.values(caches(within.recipe)) : [])]) system.folder(folder)
    if (within) await this.#install(key, run, within.recipe, within.dir, within.sha, withinHome, queue, 'within-', withinTools!, caches(within.recipe))
    await this.#install(key, run, ownInstall, dir, stamp, join(scratchHome, slug), queue, '', ownTools, caches(recipe))
    if (!this.#live(key, run)) return

    /* Start every process in order on one scratch: in ONE lease with every port when the queue can (2.170.0), else
       each on a lease of its own. */
    this.#set(key, run, { phase: 'starting', since: system.now() })
    const scratch = join(scratchHome, slug, 'scratch')
    const runDir = join(scratchHome, slug, 'run')
    for (const folder of [...scratchFolders(scratch), runDir]) system.folder(folder)
    const ports: Record<string, number> = {}
    const processes = planOf(recipe, within?.recipe ?? null)
    if (queue?.lease?.includes(WORK_PORTS)) {
      const lease = queue.lease
      const parts = processes.map((planned) => {
        const owner = planned.root === 'within' ? within!.recipe : recipe
        const tools = planned.root === 'within' ? withinTools! : ownTools
        return { planned, root: planned.root === 'within' ? within!.dir : dir, owner, tools }
      })
      const together = await this.#startTogether(key, run, parts, { scratch, runDir, lease, queue, change, caches })
      if (together === null) return
      Object.assign(ports, together)
    }
    for (const planned of queue?.lease?.includes(WORK_PORTS) ? [] : processes) {
      const root = planned.root === 'within' ? within!.dir : dir
      const owner = planned.root === 'within' ? within!.recipe : recipe
      const tools = planned.root === 'within' ? withinTools! : ownTools
      const env = { ...scratchEnv(scratch, system.env), ...tools.env, ...caches(owner), ...envOf(planned, owner, { ports, scratch, root }) }
      const up = await this.#step(key, run, { key: `process:${planned.name}`, label: `Starting ${planned.name}` }, async () => {
        const port = await this.#start(key, run, planned.name, tools.wrap(planned.process.start), planned.process.port, env, root, runDir, queue, change)
        if (port === null) return null
        const ready = `http://127.0.0.1:${port}${planned.process.ready}`
        this.#log(key, run, `${planned.name}: waiting for ${ready} to answer`)
        if (!(await this.#ready(key, run, ready))) {
          if (!this.#live(key, run)) return null
          throw new Error(`${planned.name} did not answer at ${ready}.`)
        }
        return port
      })
      if (up === null) return
      ports[planned.name] = up
    }
    if (!this.#live(key, run)) return
    /* What this try took is the next one's plan. */
    if (run.repo) this.#timings.planned(run.repo, run.state.steps.map(({ key: k, label }) => ({ key: k, label })))
    /* The files the recipe names, and the scratch folder, for the person to be shown on their press. */
    const files = recipe.files.map((one) => ({ name: one.name, path: one.path.replace('{scratch}', scratch).replace('{root}', dir) }))
    this.#set(key, run, { phase: 'running', since: system.now(), views: viewsAt(recipe, within?.recipe ?? null, ports), why: null, files, data: scratch })
  }

  /**
   * Every process of a try in ONE lease of the work queue, with as many ports as they need (Jalez/kehikko#779,
   * protocol 2.170.0), taken as the person's own press: one script on scratch holds the lease, says its ports, and
   * starts each process when told, in order, each after the one before answers. A process that ends ends them all.
   * Null when the run stopped or failed (said in its state).
   */
  async #startTogether(
    key: string,
    run: Run,
    parts: { planned: ReturnType<typeof planOf>[number]; root: string; owner: TryRecipe; tools: ToolEnv }[],
    facts: { scratch: string; runDir: string; lease: string; queue: QueueLines; change: Change; caches: (owner: TryRecipe) => Record<string, string> },
  ): Promise<Record<string, number> | null> {
    const { system } = this.options
    const { scratch, runDir } = facts
    const at = (name: string) => join(runDir, name)
    for (const name of ['ports', 'next']) system.remove(at(name))
    for (const part of parts) system.remove(at(`${part.planned.name.replace(/[^a-z0-9.-]/g, '-')}.sh.exit`))
    await system.run(['mkfifo', at('next')], { cwd: runDir })
    const supervisor = [
      '#!/bin/sh',
      '# Written by Try it: one lease for every process of a try. Says its ports, then starts each process when told.',
      `printf '%s' "$PORTS" > ${quoted(at('ports'))}`,
      "trap 'kill 0' TERM INT HUP",
      'while :; do',
      `  read name script < ${quoted(at('next'))} || break`,
      '  [ "$name" = end ] && break',
      '  ( sh "$script" 2>&1; printf \'%s\' "$?" > "$script.exit"; kill -TERM $$ ) | awk -v n="$name" \'{ print n ": " $0; fflush() }\' &',
      'done',
      'wait',
      '',
    ].join('\n')
    system.write(at('try.sh'), supervisor)
    const label = `Try ${changeSaid(facts.change).slice(0, 60)}`
    const line = leaseLineFor(facts.lease, { command: `sh ${quoted(at('try.sh'))}`, label, ports: parts.length, personPass: run.personPass, ...(facts.queue.personFlag ? { personFlag: facts.queue.personFlag } : {}), quote: quoted })
    const child = system.start(line, { cwd: runDir, env: system.env, line: (text) => this.#log(key, run, text) })
    this.#add(run, child)
    void child.exited.then((code) => {
      if (!this.#live(key, run) || !run.children.includes(child)) return
      run.children = []
      /* Which process ended, by the exit file its wrapper wrote; none: the lease itself ended (the queue refused it). */
      const ended = parts.find((part) => system.read(at(`${part.planned.name.replace(/[^a-z0-9.-]/g, '-')}.sh.exit`)) !== null)
      if (ended) {
        const exit = Number(system.read(at(`${ended.planned.name.replace(/[^a-z0-9.-]/g, '-')}.sh.exit`)))
        this.#failed(run, { key: `process:${ended.planned.name}`, label: `Running ${ended.planned.name}` }, Number.isFinite(exit) ? exit : null, `${ended.planned.name}: `)
        this.#set(key, run, { phase: 'failed', since: system.now(), views: [], why: `${ended.planned.name} stopped${exit ? ` (exit ${exit})` : ''}.` })
      } else {
        this.#failed(run, { key: 'lease', label: `Taking one lease of ${parts.length} ports` }, code)
        this.#set(key, run, { phase: 'failed', since: system.now(), views: [], why: `The lease ended${code ? ` (exit ${code})` : ''}: ${run.state.log.at(-1) ?? 'the work queue said nothing'}`.slice(0, 600) })
      }
      void this.#report(key, run, 'auto')
    })
    /* Its ports, as the lease gave them: one per process, in order. */
    const until = system.now() + (this.options.readyWithinMs ?? 180_000)
    let given: number[] = []
    while (system.now() < until) {
      if (!this.#live(key, run) || !run.children.includes(child)) return null
      given = (system.read(at('ports')) ?? '').trim().split(/\s+/).map(Number).filter((n) => Number.isInteger(n) && n > 0)
      if (given.length >= parts.length) break
      await system.pause(500)
    }
    if (given.length < parts.length) throw new Error(`The lease of ${parts.length} ports was not given: the work queue may be full. Press Try again later.`)
    const ports: Record<string, number> = {}
    parts.forEach((part, index) => (ports[part.planned.name] = given[index]!))
    for (const part of parts) {
      const { planned, root, owner, tools } = part
      const name = planned.name.replace(/[^a-z0-9.-]/g, '-')
      const port = ports[planned.name]!
      const env = { ...scratchEnv(scratch, system.env), ...tools.env, ...facts.caches(owner), ...envOf(planned, owner, { ports, scratch, root }) }
      const assigned = Object.entries(env)
        .filter(([variable]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(variable))
        .map(([variable, value]) => `${variable}=${quoted(value)}`)
      system.write(at(`${name}.sh`), ['#!/bin/sh', `cd ${quoted(root)} || exit 1`, `exec env -i ${assigned.join(' ')} ${planned.process.port}=${port} sh -c ${quoted(tools.wrap(planned.process.start))}`, ''].join('\n'))
      const up = await this.#step(key, run, { key: `process:${planned.name}`, label: `Starting ${planned.name}` }, async () => {
        if (!(await this.#tell(key, run, child, at('next'), `${name} ${at(`${name}.sh`)}`))) return null
        const ready = `http://127.0.0.1:${port}${planned.process.ready}`
        this.#log(key, run, `${planned.name}: waiting for ${ready} to answer`)
        if (!(await this.#ready(key, run, ready))) {
          if (!this.#live(key, run)) return null
          throw new Error(`${planned.name} did not answer at ${ready}.`)
        }
        return port
      })
      if (up === null) return null
    }
    await this.#tell(key, run, child, at('next'), 'end -')
    return ports
  }

  /** One line to the lease's script, through its pipe; tried again while it is between two reads. False: it is gone. */
  async #tell(key: string, run: Run, child: Child, pipe: string, line: string): Promise<boolean> {
    const { system } = this.options
    for (let tries = 0; tries < 50; tries++) {
      if (!this.#live(key, run) || !run.children.includes(child)) return false
      if (system.signal(pipe, `${line}\n`)) return true
      await system.pause(100)
    }
    return false
  }

  async #within(top: string, remotes: Record<string, string>, shelf: string, change: Change, within: NonNullable<TryRecipe['within']>): Promise<{ recipe: TryRecipe; dir: string; sha: string }> {
    const { system } = this.options
    const name = `try-within-${within.repo.replace(/[^A-Za-z0-9]+/g, '-').toLowerCase()}-${within.ref.replace(/[^A-Za-z0-9]+/g, '-')}`
    const dir = join(shelf, name)
    const remote = remoteForRepo(remotes, within.repo)
    let sha: string
    if (remote) {
      /* This project is a clone of it: a worktree of its own repository. */
      const kept = `refs/kehikot-try/within-${within.ref.replace(/[^A-Za-z0-9]+/g, '-')}`
      await this.#git(['fetch', '--quiet', '--no-tags', '--no-write-fetch-head', remote, `+refs/heads/${within.ref}:${kept}`], top, `Could not fetch ${within.repo} ${within.ref}`)
      sha = await this.#git(['rev-parse', kept], top, 'Could not read it')
      if (system.exists(join(dir, '.git'))) await this.#git(['checkout', '--quiet', '--no-overwrite-ignore', '--detach', sha], dir, `Could not move ${within.repo}`)
      else await this.#git(['worktree', 'add', '--quiet', '--detach', dir, sha], top, `Could not check out ${within.repo}`)
    } else {
      /* A clone without the history's contents (blobless), kept beside the tries and reused. */
      if (!system.exists(join(dir, '.git'))) {
        system.folder(shelf)
        await this.#git(['clone', '--quiet', '--filter=blob:none', '--no-checkout', `https://${change.host || 'github.com'}/${within.repo}.git`, dir], shelf, `Could not clone ${within.repo}`)
      }
      await this.#git(['fetch', '--quiet', '--no-tags', 'origin', `+refs/heads/${within.ref}:refs/kehikot-try/within`], dir, `Could not fetch ${within.repo} ${within.ref}`)
      sha = await this.#git(['rev-parse', 'refs/kehikot-try/within'], dir, 'Could not read it')
      await this.#git(['checkout', '--quiet', '--no-overwrite-ignore', '--detach', sha], dir, `Could not check out ${within.repo}`)
    }
    const read = readRecipe(system.read(join(dir, TRY_RECIPE_FILE)))
    if (read === null) throw new Error(`${within.repo} at ${within.ref} has no ${TRY_RECIPE_FILE}, so there is nothing to try this inside.`)
    if (!read.ok) throw new Error(`${within.repo}: ${read.why}`)
    if (read.recipe.within) throw new Error(`${within.repo} is itself tried inside another app; one level is all Try it starts.`)
    return { recipe: read.recipe, dir, sha }
  }

  /**
   * Where the space's own checkout is: the worktree the host made for this space in the project's own repository
   * (`checkouts.list`), when it is there and is a worktree of that repository; else the project folder. Never a folder
   * the page names.
   */
  async #here(project: string, top: string, asked: Here): Promise<{ dir: string; here: Here }> {
    const { system } = this.options
    const same = (one: readonly string[]) => one.length === asked.ids.length && one.every((id, at) => id === asked.ids[at])
    const listed = asked.ids.length > 0 ? await (this.options.checkouts?.(project) ?? Promise.resolve(null)).catch(() => null) : []
    if (listed === null) this.options.said?.(`Kehikot did not say which worktree it made for ${asked.ids.join('/')}, so the project folder runs.`)
    const made = listed ?? []
    const mine = made.find((one) => same(one.space) && one.repository === '.' && !one.finished && system.exists(join(one.folder, '.git')))
    if (mine) {
      const common = async (dir: string) => (await this.options.system.run(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: dir })).out.trim()
      if ((await common(mine.folder)) === (await common(top))) {
        const branch = await this.#branchOf(mine.folder)
        return { dir: mine.folder, here: { space: asked.space, ids: asked.ids, at: 'worktree', ...(branch ? { branch } : {}) } }
      }
    }
    const branch = await this.#branchOf(top)
    return { dir: top, here: { space: asked.space, ids: asked.ids, at: 'project', ...(branch ? { branch } : {}) } }
  }

  /** The branch checked out in a folder; null when it is detached. */
  async #branchOf(dir: string): Promise<string | null> {
    const ran = await this.options.system.run(['git', 'symbolic-ref', '--quiet', '--short', 'HEAD'], { cwd: dir })
    return ran.code === 0 && ran.out.trim() ? ran.out.trim() : null
  }

  /** The commit and what the files an install reads say now, as one stamp. */
  #inputsOf(dir: string, sha: string): string {
    const hash = createHash('sha256')
    for (const name of INSTALL_INPUTS) hash.update(`${name}\0${this.options.system.read(join(dir, name)) ?? ''}\0`)
    return `${sha}:${hash.digest('hex').slice(0, 16)}`
  }

  /** The version managers the person has, found once per try in their own environment. */
  async #managers(): Promise<Managers> {
    const { system } = this.options
    const where = async (name: string) => {
      const ran = await system.run(['sh', '-c', `command -v ${name}`], { cwd: '/', env: system.env })
      const path = ran.code === 0 ? ran.out.trim().split('\n')[0] ?? '' : ''
      return path.startsWith('/') ? path : null
    }
    return { mise: await where('mise'), asdf: await where('asdf') }
  }

  /**
   * Refuse a change that brings `node_modules` (the root's or a package's) as a link out of its checkout: bun and pnpm install
   * through such a link, and `npm ci` empties what it points at, which may be the person's own checkout.
   */
  async #ownPackages(dir: string): Promise<void> {
    const listed = await this.#git(['ls-files', '-s', '-z', '--', ':(glob)**/node_modules'], dir, 'Could not read the files of the change')
    const links = listed.split('\0').flatMap((line) => /^120000 [^\t]*\t(.*)$/s.exec(line)?.[1] ?? [])
    for (const path of links) {
      const to = this.options.system.leadsOut(join(dir, path), dir)
      if (to) throw new Error(`Nothing was installed: ${path} is a link to ${to}, outside this try, and an install would change what is there. Remove that link from the branch.`)
    }
  }

  async #install(
    key: string,
    run: Run,
    recipe: TryRecipe,
    dir: string,
    sha: string,
    home: string,
    queue: QueueLines | null,
    prefix: string,
    tools: ToolEnv,
    caches: Record<string, string>,
  ): Promise<void> {
    const { system } = this.options
    const stamp = join(home, 'installed')
    if (system.read(stamp)?.trim() === sha) return
    await this.#ownPackages(dir)
    const warmth = system.exists(join(dir, 'node_modules')) ? 'warm' : 'cold'
    for (const [at, line] of recipe.install.entries()) {
      if (!this.#live(key, run)) return
      const wrapped = tools.wrap(line)
      const argv = queue?.install ? ['sh', '-c', queue.install.replace(WORK_COMMAND, `sh -c ${quoted(wrapped)}`)] : ['sh', '-c', wrapped]
      /* Each line it prints is in the log as it prints it. */
      /* A line that ends badly fails its own step, so the report names it with its exit code and lines. */
      await this.#step(key, run, { key: `${prefix}install:${at}:${warmth}`, label: `Installing: ${line}` }, async () => {
        const ran = await system.run(argv, { cwd: dir, env: { ...system.env, ...tools.env, ...caches }, line: (text) => this.#log(key, run, text) })
        if (ran.code !== 0) throw new StepFailed(`${line} failed (exit ${ran.code}) in ${basename(dir)}.`, ran.code)
        return ran
      })
    }
    system.folder(home)
    system.write(stamp, `${sha}\n`)
  }

  /**
   * Start one process: a script on scratch that says its port and runs the recipe's line, inside the queue's lease
   * line (which runs in this module's own environment, where it finds the queue). The port comes back through the
   * script's port file. Without a queue that leases, a free port, said in the log.
   */
  async #start(
    key: string,
    run: Run,
    name: string,
    start: string,
    portVariable: string,
    env: Record<string, string>,
    root: string,
    runDir: string,
    queue: QueueLines | null,
    change: Change,
  ): Promise<number | null> {
    const { system } = this.options
    const file = (ext: string) => join(runDir, `${name.replace(/[^a-z0-9-]/g, '-')}.${ext}`)
    system.remove(file('port'))
    const assigned = Object.entries(env)
      .filter(([variable]) => /^[A-Za-z_][A-Za-z0-9_]*$/.test(variable))
      .map(([variable, value]) => `${variable}=${quoted(value)}`)
    const script = [
      '#!/bin/sh',
      '# Written by Try it for one process of a try: says its port, then runs the recipe line on scratch.',
      `printf '%s' "$PORT" > ${quoted(file('port'))}`,
      `exec env -i ${assigned.join(' ')} ${portVariable}="$PORT" sh -c ${quoted(start)}`,
      '',
    ].join('\n')
    system.write(file('sh'), script)
    const command = `sh ${quoted(file('sh'))}`
    let line: string
    if (queue?.lease) {
      line = queue.lease.replace('{label}', quoted(`Try ${changeSaid(change).slice(0, 60)} · ${name}`)).replace(WORK_COMMAND, quoted(command))
    } else {
      const port = await system.freePort()
      this.#log(key, run, `No work queue here leases ports, so ${name} runs on port ${port}.`)
      line = `PORT=${port} ${command}`
    }
    const child = system.start(line, { cwd: root, env: system.env, line: (text) => this.#log(key, run, `${name}: ${text}`) })
    this.#add(run, child)
    void child.exited.then((code) => {
      if (!this.#live(key, run) || !run.children.includes(child)) return
      for (const other of run.children) if (other !== child) other.stop()
      run.children = []
      const tail = run.state.log.slice(-3).join(' / ')
      this.#failed(run, { key: `process:${name}`, label: `Running ${name}` }, code, `${name}: `)
      this.#set(key, run, {
        phase: 'failed',
        since: system.now(),
        views: [],
        why: `${name} stopped${code ? ` (exit ${code})` : ''}.${tail ? ` Last said: ${tail}` : ''}`.slice(0, 600),
      })
      void this.#report(key, run, 'auto')
    })
    /* Wait for the script to say its port. */
    const until = system.now() + (this.options.readyWithinMs ?? 180_000)
    while (system.now() < until) {
      if (!this.#live(key, run) || !run.children.includes(child)) return null
      const said = Number(system.read(file('port')))
      if (Number.isInteger(said) && said > 0) return said
      await system.pause(READY_EVERY_MS)
    }
    throw new Error(`${name} was not given a port: the work queue may be full. Stop another dev server and press Try again.`)
  }

  /** Wait until the process answers, while it runs. Bounded: a process that never answers fails the run. */
  async #ready(key: string, run: Run, url: string): Promise<boolean> {
    const { system } = this.options
    const until = system.now() + (this.options.readyWithinMs ?? 180_000)
    while (system.now() < until) {
      if (!this.#live(key, run)) return false
      if (await system.answers(url)) return true
      await system.pause(READY_EVERY_MS)
    }
    return false
  }

  /** Whether a phase is busy, for the header. */
  static busy(state: TryState): boolean {
    return BUSY.includes(state.phase)
  }
}
