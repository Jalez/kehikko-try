import { z } from 'zod'

import { recipeText } from '../engine/recipe.ts'
import { changeSaid, lineSaid, stateSaid, type TryState } from '../engine/state.ts'

/**
 * The MCP door: one tool, `read_try`, which reads. An agent never starts, stops or refreshes a try (those are the
 * person's presses, and no `agents: true` is on them); it may read what is tried and commit a draft recipe in a
 * pull request of its own.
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
]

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
  /** 2.166.0: the space's own branch, tried as it is in the project's repository. */
  local: z.object({ branch: z.string().regex(/^[A-Za-z0-9._/-]{1,255}$/), space: z.string().max(200) }).optional(),
}).refine((one) => (one.local ? true : one.number > 0 && one.repo !== '' && one.host !== ''), { message: 'a change names its repository and number' })

/** What `read_try` says: plain text, one block per kehikko. */
export function readTry(project: string, tries: readonly { kehikko: string; state: TryState }[], now: number): string {
  if (tries.length === 0) return `Nothing has been tried in ${project} since Try it started. The person presses Try on a picked pull or merge request.`
  return tries
    .map(({ kehikko, state }) => {
      const lines = [`Kehikko ${kehikko || '(none)'}: ${state.change ? changeSaid(state.change) : 'nothing tried'} — ${stateSaid(state, now) ?? 'idle'}.`, lineSaid(state)]
      if (state.sha) lines.push(`At commit ${state.sha.slice(0, 12)}.`)
      if (state.failure) lines.push(`Failed step: ${state.failure.label}${state.failure.exit !== null ? ` (exit ${state.failure.exit})` : ''}.`)
      if (state.recipe) lines.push(`Recipe from ${state.recipe.from === 'branch' ? 'the branch' : state.recipe.from === 'checkout' ? 'the person\'s checkout' : 'what Try it keeps for the person'}:`, state.recipe.text.trimEnd())
      for (const view of state.views) lines.push(`View "${view.name}": ${view.url}`)
      if (state.warm.length) lines.push(`Kept warm: ${state.warm.join(', ')}.`)
      if (state.draft) lines.push(`Draft recipe (${state.draft.from}) — commit it as .kehikot/try/recipe.json in a pull request of its own if the person wants it kept:`, recipeText(state.draft.recipe))
      if (state.log.length) lines.push('Last lines:', ...state.log.slice(-12))
      return lines.join('\n')
    })
    .join('\n\n')
}
