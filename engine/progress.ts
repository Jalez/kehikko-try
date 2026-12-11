/**
 * How far a try has got while it starts, and an honest guess of what is left (Jalez/kehikko#773). Pure.
 *
 * A try is a list of steps (fetch, checkout, the app it is seen inside, each install line, each process until its
 * ready path answers). Each step's time is kept per repository (`server/timings.ts`), split by whether the caches
 * were warm, so the guess is "about N min left" from what the same steps took before, and the work left. With no
 * history for a step still to come, there is no guess: the words say "step X of Y".
 */

export interface PlannedStep {
  /** What the timing is kept under: `fetch`, `checkout:new`, `install:0:cold`, `process:web`. */
  key: string
  /** What a person reads: "Installing: bun install --frozen-lockfile". */
  label: string
}

export interface Step extends PlannedStep {
  startedAt: number
  /** Null while it runs. */
  endedAt: number | null
}

/** Samples kept per step: the latest few, so one slow day does not rule forever. */
export const SAMPLES = 5

/** The middle of the samples, or null with none. */
export function median(samples: readonly number[] | undefined): number | null {
  if (!samples || samples.length === 0) return null
  const sorted = [...samples].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle]! : Math.round((sorted[middle - 1]! + sorted[middle]!) / 2)
}

/** The samples after one more, newest last, at most `SAMPLES`. */
export function withSample(samples: readonly number[] | undefined, ms: number): number[] {
  return [...(samples ?? []), Math.max(0, Math.round(ms))].slice(-SAMPLES)
}

export interface Progress {
  /** Steps finished, and how many there are in all (the plan, or as many as have been seen). */
  done: number
  total: number
  /** The step running now, 1-based, and its words; null when none is. */
  current: { at: number; label: string } | null
  /** Milliseconds left, when every step still to come has a history; null otherwise. */
  leftMs: number | null
  /** How far along, 0 to 1: by time when there is a guess, by steps otherwise. */
  fraction: number
}

/**
 * Where a try stands. `plan` is every step it will take, in order (the steps it has taken are its first ones);
 * `expected` the usual time of each step by key. The step running now counts what is left of its usual time, never
 * less than nothing.
 */
export function progressOf(steps: readonly Step[], plan: readonly PlannedStep[], expected: Readonly<Record<string, number>>, now: number): Progress {
  const done = steps.filter((one) => one.endedAt !== null).length
  const running = steps.find((one) => one.endedAt === null) ?? null
  const total = Math.max(plan.length, steps.length)
  const current = running ? { at: steps.indexOf(running) + 1, label: running.label } : null
  const ahead = plan.slice(steps.length)
  const usual = (key: string): number | null => (Object.hasOwn(expected, key) ? expected[key]! : null)
  let leftMs: number | null = 0
  let spent = 0
  for (const one of steps) {
    const ms = usual(one.key)
    if (one.endedAt !== null) spent += one.endedAt - one.startedAt
    else if (ms === null) leftMs = null
    else if (leftMs !== null) {
      const took = now - one.startedAt
      spent += took
      leftMs += Math.max(0, ms - took)
    }
  }
  for (const one of ahead) {
    const ms = usual(one.key)
    if (ms === null) leftMs = null
    else if (leftMs !== null) leftMs += ms
  }
  const fraction =
    leftMs !== null && spent + leftMs > 0 ? Math.min(1, spent / (spent + leftMs)) : total > 0 ? Math.min(1, (done + (running ? 0.5 : 0)) / total) : 0
  return { done, total, current, leftMs, fraction }
}

/** "about 3 min left", "about 40 s left", "less than 10 s left"; null with no guess. */
export function leftSaid(leftMs: number | null): string | null {
  if (leftMs === null) return null
  const seconds = Math.round(leftMs / 1000)
  if (seconds < 10) return 'less than 10 s left'
  if (seconds < 90) return `about ${Math.round(seconds / 10) * 10} s left`
  return `about ${Math.round(seconds / 60)} min left`
}

/** The words beside the bar: the guess when there is one, else the step count, with what runs now. */
export function progressSaid(progress: Progress): string {
  const left = leftSaid(progress.leftMs)
  const step = progress.current ? `Step ${progress.current.at} of ${progress.total}: ${progress.current.label}` : `${progress.done} of ${progress.total} steps done`
  return left ? `${step} · ${left}` : step
}
