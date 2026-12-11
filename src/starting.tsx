import { FlaskConical } from 'lucide-react'

import { leftSaid, progressOf, progressSaid } from '../engine/progress.ts'
import { BUSY, type TryState } from '../engine/state.ts'

/**
 * The starting phase, live (Jalez/kehikko#773): the Try it bottle in the middle, bubbling (still for reduced motion),
 * a bar below it from facts (how long each step took before for this repository, and what is left; the step count
 * when there is no history), and the log, collapsible, with its current line always visible. Strings are text.
 */
export function Starting({ state, now }: { state: TryState; now: number }) {
  if (!BUSY.includes(state.phase)) return null
  const progress = progressOf(state.steps, state.plan, state.expected, now)
  const said = progressSaid(progress)
  const left = leftSaid(progress.leftMs)
  const step = progress.current ? `Step ${progress.current.at} of ${progress.total}: ${progress.current.label}` : `${progress.done} of ${progress.total} steps done`
  const last = state.log.at(-1) ?? ''
  return (
    <section className="flex flex-col items-center gap-3 py-4" aria-label="Starting" data-starting>
      <div className="try-bottle relative text-muted-foreground" aria-hidden="true">
        <FlaskConical className="size-14" strokeWidth={1.5} />
        <span className="try-bubble" style={{ left: '44%', animationDelay: '0s' }} />
        <span className="try-bubble" style={{ left: '54%', animationDelay: '0.6s' }} />
        <span className="try-bubble" style={{ left: '49%', animationDelay: '1.2s' }} />
      </div>
      <div
        className="h-1.5 w-full max-w-sm overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="Starting"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress.fraction * 100)}
        aria-valuetext={said}
      >
        <div className="h-full rounded-full bg-primary transition-[width] duration-500 motion-reduce:transition-none" style={{ width: `${Math.max(3, Math.round(progress.fraction * 100))}%` }} />
      </div>
      {/* The guess on a line of its own, so a narrow container never cuts it; the step below, cut with its tooltip. */}
      <p className="w-full max-w-sm text-center text-xs text-muted-foreground" data-progress-said={said}>
        {left ? (
          <span className="block font-medium text-foreground" data-progress-left>
            {left}
          </span>
        ) : null}
        <span className="block truncate" title={step}>
          {step}
        </span>
      </p>
      {state.takes ? (
        <p className="w-full max-w-sm text-center text-xs text-muted-foreground" data-takes>
          Takes {state.takes}.
        </p>
      ) : null}
      <details className="w-full max-w-full text-xs" data-starting-log>
        <summary className="flex min-w-0 cursor-pointer gap-1 text-muted-foreground">
          <span className="shrink-0">Log</span>
          <span className="min-w-0 truncate font-mono" title={last}>
            {last}
          </span>
        </summary>
        <pre className="mt-1 max-h-48 overflow-auto whitespace-pre-wrap break-words rounded border p-2 font-mono">{state.log.join('\n')}</pre>
      </details>
    </section>
  )
}
