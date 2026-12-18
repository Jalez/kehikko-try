import { z } from 'zod'

import { LIMITS, SPACE_ID, tryRecipeSchema } from 'kehikot-module-protocol'

import { recipeText, type Draft } from '../engine/recipe.ts'
import { changeSaid, lineSaid, stateSaid, type TryState } from '../engine/state.ts'

/**
 * The MCP door: `read_try`, which reads, and `propose_recipe`, which keeps an agent's recipe as a proposal the person
 * takes with one press. An agent never starts, stops or refreshes a try (those are the person's presses, and no
 * `agents: true` is on them); it may read what is tried, propose a recipe, and commit one in a pull request of its own.
 */

export interface Tool {
  name: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}

export const TRY_TOOLS: readonly Tool[] = [
  {
    name: 'read_try',
    description:
      'What Try it is running in a project, per kehikko: the pull or merge request tried, its state, the addresses of its views, '
      + 'the last lines its processes printed, and a draft recipe when the branch has none. Read-only: you never start, stop or refresh a try.',
    inputSchema: {
      type: 'object',
      properties: { project: { type: 'string', description: 'The project folder, absolute.' } },
      required: ['project'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: true },
  },
  {
    name: 'propose_recipe',
    description:
      'Propose a recipe (.kehikot/try/recipe.json, version 1) for a project\'s repository, for the person to take with one press. '
      + 'It is kept as a proposal and shown in place of the draft, or as a fix of a failed try; nothing runs until the person presses. '
      + 'Draft it from read_try, test its lines yourself in your own shell if you like, then propose it with why in one sentence. '
      + 'It never starts, stops or refreshes a try.',
    inputSchema: {
      type: 'object',
      properties: {
        project: { type: 'string', description: 'The project folder, absolute.' },
        recipe: { type: 'object', description: 'The recipe, as .kehikot/try/recipe.json holds it: { version: 1, install: [...], processes: [{ name, start, port?, env?, ready? }], views?, data? }.' },
        why: { type: 'string', description: 'One sentence the person reads: what you changed from the draft, and why.' },
      },
      required: ['project', 'recipe', 'why'],
      additionalProperties: false,
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
  },
]

/** What `propose_recipe` takes: a recipe the protocol reads, and one sentence. */
export const proposalSchema = z.object({
  project: z.string(),
  recipe: tryRecipeSchema,
  why: z.string().max(400).default(''),
})

/** A change as the page sends it: what `tracker.get` said of it. Checked here; the repository is matched to a remote before anything is fetched. */
export const changeSchema = z.object({
  ref: z.string().min(1).max(200),
  tracker: z.enum(['github', 'gitlab']),
  host: z.string().regex(/^[A-Za-z0-9.-]{0,253}$/),
  repo: z.string().regex(/^$|^[A-Za-z0-9_.-]+(\/[A-Za-z0-9_.-]+)+$/).max(255),
  number: z.number().int().min(0).max(10_000_000),
  title: z.string().max(400).default(''),
  url: z.string().max(2048).default(''),
  state: z.enum(['open', 'closed', 'merged']).default('open'),
  headBranch: z.string().max(255).optional(),
  lastPushAt: z.string().max(40).optional(),
  headSha: z.string().regex(/^[0-9a-f]{7,64}$/).optional(),
  fork: z.string().max(255).optional(),
  /**
   * The space's own checkout, run in place. Only the space is taken from the page: which folder that is, and its
   * branch, the server asks the host (`checkouts.list`), never the page.
   */
  local: z
    .object({ space: z.string().max(200).default(''), ids: z.array(z.string().regex(SPACE_ID)).max(LIMITS.SPACE_DEPTH) })
    .transform(({ space, ids }) => ({ space, ids }))
    .optional(),
}).refine((one) => (one.local ? true : one.number > 0 && one.repo !== '' && one.host !== ''), { message: 'a change names its repository and number' })

/** What `read_try` says: plain text, one block per kehikko. */
export function readTry(project: string, tries: readonly { kehikko: string; state: TryState }[], now: number, before: Draft | null = null): string {
  if (tries.length === 0) {
    const none = `Nothing has been tried in ${project} since Try it started. The person presses Try on a picked pull or merge request.`
    return before ? [none, `What Try it would draft from this checkout (${before.from}):`, ...draftSaid(before)].join('\n') : none
  }
  return tries
    .map(({ kehikko, state }) => {
      const lines = [`Kehikko ${kehikko || '(none)'}: ${state.change ? changeSaid(state.change) : 'nothing tried'} — ${stateSaid(state, now) ?? 'idle'}.`, lineSaid(state)]
      if (state.sha) lines.push(`At commit ${state.sha.slice(0, 12)}.`)
      if (state.failure) lines.push(`Failed step: ${state.failure.label}${state.failure.exit !== null ? ` (exit ${state.failure.exit})` : ''}.`)
      if (state.recipe) lines.push(`Recipe from ${state.recipe.from === 'branch' ? 'the branch' : state.recipe.from === 'checkout' ? 'the person\'s checkout' : 'what Try it keeps for the person'}:`, state.recipe.text.trimEnd())
      for (const view of state.views) lines.push(`View "${view.name}": ${view.url}`)
      if (state.warm.length) lines.push(`Kept warm: ${state.warm.join(', ')}.`)
      if (state.draft) lines.push(`Draft recipe (${state.draft.from}) — propose a better one with propose_recipe, or commit it as .kehikot/try/recipe.json in a pull request of its own if the person wants it kept:`, ...draftSaid(state.draft))
      if (state.fixes.length) lines.push('Fixes offered to the person, each one press:', ...state.fixes.map((fix) => `- ${fix.label}: ${fix.why}`))
      if (state.log.length) lines.push('Last lines:', ...state.log.slice(-12))
      return lines.join('\n')
    })
    .join('\n\n')
}

/** A draft in words: its question and choices when it asks one, else its recipe; then its notes. */
function draftSaid(draft: Draft): string[] {
  const lines = draft.question
    ? [`It asks the person: ${draft.question.text}`, ...draft.question.choices.map((choice, at) => `Choice ${at + 1}, ${choice.label}:\n${recipeText(choice.recipe).trimEnd()}`)]
    : [recipeText(draft.recipe).trimEnd()]
  return [...lines, ...draft.notes.map((note) => `Note: ${note}`)]
}
