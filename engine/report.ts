import { LIMITS } from 'kehikot-module-protocol'

import { recipeText } from './recipe.ts'
import { changeSaid, type TryState } from './state.ts'

/**
 * A failed try, told to the kehikko's agent (Jalez/kehikko#777): plain text with everything it needs to fix the
 * recipe or the environment without the person relaying it. Pure. It asks the agent to read `read_try`, fix what it
 * can, and tell the person when Try can be pressed again: it never asks the agent to start the try itself.
 */

/** How many of the failed step's last lines a report carries. */
export const REPORT_LINES = 15

/** Where the recipe in use came from, in words. */
export const RECIPE_FROM = {
  branch: 'the branch being tried',
  checkout: 'your checkout (the branch has none)',
  mine: 'the recipe Try it keeps for the person (neither the branch nor the checkout has one)',
} as const
export type RecipeFrom = keyof typeof RECIPE_FROM

/** The failed step, as the engine kept it: what it was, its exit code when it had one, and its last lines. */
export interface Failure {
  /** Its key (`install:0:cold`), so one failure is reported once. */
  key: string
  label: string
  exit: number | null
  lines: string[]
}

/** What makes one failure one: the change, the commit, the step and when it failed. */
export function failureKey(state: Pick<TryState, 'change' | 'sha' | 'since'>, failure: Pick<Failure, 'key'>): string {
  const change = state.change ? `${state.change.repo || 'local'}#${state.change.number}${state.change.local ? `:${state.change.local.at ?? 'here'}${state.change.local.branch ? `:${state.change.local.branch}` : ''}` : ''}` : 'none'
  return `${change}@${state.sha ?? 'unknown'}/${failure.key}/${state.since}`
}

/** The recipe as one line of JSON when it reads as JSON, else as it is: a report is short. */
function compact(text: string): string {
  try {
    return JSON.stringify(JSON.parse(text))
  } catch {
    return text.replace(/\s+/g, ' ').trim()
  }
}

/**
 * The report's text, at most `most` characters (a message body's bound, `LIMITS.MESSAGE_BODY`): what failed and
 * where come first and are kept whole; the step's last lines are cut from the oldest, then the recipe, to fit. Nothing
 * in it is markup; the agent reads it as text, and `read_try` has the whole log.
 */
export function reportOf(
  state: Pick<TryState, 'change' | 'sha' | 'why'> & { failure: Failure | null; recipe: { text: string; from: RecipeFrom } | null },
  project: string,
  most: number = LIMITS.MESSAGE_BODY,
): string {
  const what = state.change ? changeSaid(state.change) : 'a change'
  const failure = state.failure
  const head = [
    `Try it could not start ${what}${state.sha ? ` at commit ${state.sha.slice(0, 12)}` : ''} in ${project}.`,
    failure ? `Failed step: ${failure.label}${failure.exit !== null ? ` (exit ${failure.exit})` : ''}.` : `It failed before any step: ${state.why ?? 'no reason was said'}.`,
    ...(state.why && failure ? [`Try it said: ${state.why}`] : []),
  ].join('\n')
  const tail = `Read read_try { project: "${project}" } for its state and whole log, fix the recipe or the environment where you can, and tell the person when Try can be pressed again. Do not start the try yourself: pressing Try is the person's.`
  const recipe = state.recipe ? `Recipe in use, from ${RECIPE_FROM[state.recipe.from]}: ${compact(state.recipe.text)}` : 'No recipe was read yet.'
  let lines = failure ? failure.lines.slice(-REPORT_LINES) : []
  const build = (r: string) => [head, ...(lines.length ? ['Last lines of that step (a refusal from the work queue says why):', ...lines.map((line) => `  ${line}`)] : []), r, tail].join('\n\n').replace(/\n\n {2}/g, '\n  ')
  let text = build(recipe)
  while (text.length > most && lines.length > 3) {
    lines = lines.slice(1)
    text = build(recipe)
  }
  if (text.length > most) text = build(`${recipe.slice(0, Math.max(40, recipe.length - (text.length - most) - 1))}…`)
  return text.slice(0, most)
}

export { recipeText }
