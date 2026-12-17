import type { ChecklistForRef, ChecklistState } from 'kehikot-module-protocol'

import type { Change } from './refs.ts'

/**
 * The person's standing checklist for the change shown, as the module that keeps checklists says it. Pure. Try it
 * keeps nothing of it and has no list of its own: every line, answer and note is that module's record.
 */

/** What the page is told: who keeps it (`source`, whose `context.content` says when it moved), and the list, or one line why there is none. */
export interface ChecklistSaid {
  source: string | null
  standing: ChecklistForRef['standing']
  why: string
}
export type ChecklistLine = NonNullable<ChecklistSaid['standing']>['items'][number]

/** The answers a person gives from here, in the order they are drawn. `blocked` is shown and not offered. */
export const ANSWERS = ['working', 'passed', 'failed', 'na'] as const satisfies readonly ChecklistState[]
export type Answer = (typeof ANSWERS)[number]

export const STATE_WORDS: Record<ChecklistState, string> = { working: 'Working', passed: 'Passed', failed: 'Failed', na: 'Not applicable', blocked: 'Blocked' }

/** As long as a note may be, as the checklist's keeper cuts one. */
export const NOTE_MOST = 400

/** The type a change's ref is told with: GitHub and GitLab have standing checklists of their own. */
export const refTypeOf = (change: Pick<Change, 'tracker'>): 'pr' | 'mr' => (change.tracker === 'gitlab' ? 'mr' : 'pr')

/** "2 of 5 answered, 1 failed". Working and blocked are no answer yet. */
export function countSaid(lines: readonly ChecklistLine[]): string {
  const count = (...states: ChecklistState[]) => lines.filter((one) => one.state !== null && states.includes(one.state)).length
  const failed = count('failed')
  return `${count('passed', 'failed', 'na')} of ${lines.length} answered${failed ? `, ${failed} failed` : ''}`
}

/** One line's state with who said it and the note, as text: "Failed · pressed in Try it: blank page". */
export function lineStateSaid(line: ChecklistLine): string {
  if (line.state === null) return 'Not answered'
  return `${STATE_WORDS[line.state]}${line.by ? ` · ${line.by}` : ''}${line.note ? `: ${line.note}` : ''}`
}
